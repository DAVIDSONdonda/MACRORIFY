package com.onlyfaucet.solver

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.graphics.*
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.*
import android.util.DisplayMetrics
import android.view.*
import android.widget.*
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import org.opencv.android.OpenCVLoader
import org.opencv.android.Utils
import org.opencv.core.Core
import org.opencv.core.Mat
import org.opencv.core.Point
import org.opencv.imgproc.Imgproc
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlin.math.roundToInt

class ScreenCaptureService : Service() {
    companion object { private const val CHANNEL = "screen_detector"; private const val NOTIFICATION = 4101; private const val FPS = 8L }
    private lateinit var wm: WindowManager
    private var projection: MediaProjection? = null
    private var reader: ImageReader? = null
    private var virtualDisplay: android.hardware.display.VirtualDisplay? = null
    private var overlay: SelectionOverlay? = null
    private var overlayParams: WindowManager.LayoutParams? = null
    private val handler = Handler(Looper.getMainLooper())
    private var detecting = false
    private var templateId: String? = null
    private var targetText: String = ""
    private var ocrBusy = false
    private val textRecognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
    private var threshold = .8
    private var delayMs = 1000
    private var clickOnMatch = true
    private var lastClick = 0L
    private var width = 0
    private var height = 0

    override fun onCreate() { super.onCreate(); wm = getSystemService(WINDOW_SERVICE) as WindowManager; channel() }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Android exige qu’un service démarré en foreground appelle startForeground
        // rapidement, avant toute opération de capture ou d’affichage overlay.
        startForegroundCompat("Capture d’écran active")
        when (intent?.action) {
            ScreenDetectorModule.ACTION_CAPTURE_TEMPLATE, ScreenDetectorModule.ACTION_CAPTURE_REGION -> {
                if (prepareProjection(intent)) {
                    showOverlay(intent.action == ScreenDetectorModule.ACTION_CAPTURE_TEMPLATE, intent.getStringExtra("templateName") ?: "Image")
                }
            }
            ScreenDetectorModule.ACTION_START_DETECTION -> {
                templateId = intent.getStringExtra("templateId")?.takeIf { it.isNotBlank() }
                targetText = intent.getStringExtra("targetText")?.trim().orEmpty()
                threshold = intent.getDoubleExtra("threshold", .8); delayMs = intent.getIntExtra("delayMs", 1000); clickOnMatch = intent.getBooleanExtra("clickOnMatch", true)
                if (prepareProjection(intent)) startLoop()
            }
            ScreenDetectorModule.ACTION_STOP_DETECTION -> stopDetection()
        }
        return START_NOT_STICKY
    }

    private fun prepareProjection(intent: Intent): Boolean {
        val data = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra("projectionData", Intent::class.java) else @Suppress("DEPRECATION") intent.getParcelableExtra("projectionData")
        val code = intent.getIntExtra("projectionCode", -1)
        if (projection == null && data != null && code == Activity.RESULT_OK) {
            val manager = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            projection = manager.getMediaProjection(code, data)
            if (projection == null) {
                broadcastError("Autorisation de capture d’écran invalide")
                stopSelf()
                return false
            }
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION") wm.defaultDisplay.getRealMetrics(metrics)
            width = metrics.widthPixels
            height = metrics.heightPixels
            reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
            virtualDisplay = projection?.createVirtualDisplay("ImageDetector", width, height, metrics.densityDpi, android.hardware.display.DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader?.surface, null, handler)
        }
        if (projection == null) {
            broadcastError("Capture d’écran indisponible")
            stopSelf()
            return false
        }
        return true
    }

    private fun startForegroundCompat(text: String) {
        val notification = notification(text)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION, notification)
        }
    }

    private fun showOverlay(template: Boolean, name: String) {
        removeOverlay()
        overlay = SelectionOverlay(this, {
            captureSelection(template, name)
        })
        val type = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
        // Même géométrie que AUTO : la vue couvre l’écran sans FLAG_LAYOUT_IN_SCREEN,
        // afin que ses coordonnées correspondent directement à MediaProjection.
        overlayParams = WindowManager.LayoutParams(width, height, type, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.START }
        wm.addView(overlay, overlayParams)
    }

    private fun captureSelection(template: Boolean, name: String) {
        val currentOverlay = overlay ?: return
        // selectionRect est local à la vue. MediaProjection, elle, fournit
        // l’écran complet : il faut donc ajouter la position réelle de la
        // fenêtre (notamment la hauteur éventuelle de la barre d’état).
        val rect = Rect(currentOverlay.selectionRect)
        val location = IntArray(2)
        currentOverlay.getLocationOnScreen(location)
        rect.offset(location[0], location[1])
        removeOverlay()
        if (!template) {
            saveRegion(rect)
            return
        }
        // Recréer la surface après le retrait de l’overlay, puis attendre une
        // image réellement disponible comme dans AUTO.
        handler.postDelayed({ beginCapture(rect, name, 0) }, 180)
    }

    private fun beginCapture(rect: Rect, name: String, attempt: Int) {
        try {
            virtualDisplay?.release()
            reader?.close()
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION") wm.defaultDisplay.getRealMetrics(metrics)
            width = metrics.widthPixels
            height = metrics.heightPixels
            reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
            virtualDisplay = projection?.createVirtualDisplay("VisualCapture", width, height, metrics.densityDpi, android.hardware.display.DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader?.surface, null, handler)
            handler.postDelayed({ readCaptureImage(rect, name, attempt) }, 350)
        } catch (e: Exception) {
            broadcastError(e.message ?: "Capture impossible")
        }
    }

    private fun readCaptureImage(rect: Rect, name: String, attempt: Int) {
        val image = reader?.acquireLatestImage()
        if (image == null) {
            if (attempt < 10) handler.postDelayed({ readCaptureImage(rect, name, attempt + 1) }, 100)
            else broadcastError("Capture impossible")
            return
        }
        try {
            val bitmap = imageToBitmap(image)
            val cropRect = Rect(rect.left.coerceIn(0, bitmap.width - 1), rect.top.coerceIn(0, bitmap.height - 1), rect.right.coerceIn(1, bitmap.width), rect.bottom.coerceIn(1, bitmap.height))
            if (cropRect.right <= cropRect.left || cropRect.bottom <= cropRect.top) {
                broadcastError("Zone invalide")
                return
            }
            val cropped = Bitmap.createBitmap(bitmap, cropRect.left, cropRect.top, cropRect.width(), cropRect.height())
            saveTemplateBitmap(cropped, name)
            cropped.recycle()
            bitmap.recycle()
            stopSelf()
        } catch (e: Exception) {
            broadcastError(e.message ?: "Capture impossible")
        } finally {
            image.close()
        }
    }

    private fun latestBitmap(): Bitmap? {
        val image = reader?.acquireLatestImage() ?: return null
        return try { imageToBitmap(image) } finally { image.close() }
    }

    private fun imageToBitmap(image: Image): Bitmap {
        val plane = image.planes[0]; val buffer = plane.buffer; val pixelStride = plane.pixelStride; val rowStride = plane.rowStride; val rowPadding = rowStride - pixelStride * image.width
        val bitmap = Bitmap.createBitmap(image.width + rowPadding / pixelStride, image.height, Bitmap.Config.ARGB_8888); bitmap.copyPixelsFromBuffer(buffer)
        return if (bitmap.width != image.width) Bitmap.createBitmap(bitmap, 0, 0, image.width, image.height) else bitmap
    }

    private fun crop(bitmap: Bitmap, rect: Rect): Bitmap? { val l = rect.left.coerceIn(0, bitmap.width - 1); val t = rect.top.coerceIn(0, bitmap.height - 1); val r = rect.right.coerceIn(l + 1, bitmap.width); val b = rect.bottom.coerceIn(t + 1, bitmap.height); return Bitmap.createBitmap(bitmap, l, t, r - l, b - t) }

    private fun screenRectToBitmap(rect: Rect, bitmap: Bitmap): Rect {
        val scaleX = bitmap.width.toFloat() / width.coerceAtLeast(1)
        val scaleY = bitmap.height.toFloat() / height.coerceAtLeast(1)
        return Rect(
            (rect.left * scaleX).roundToInt(),
            (rect.top * scaleY).roundToInt(),
            (rect.right * scaleX).roundToInt(),
            (rect.bottom * scaleY).roundToInt()
        )
    }

    private fun saveTemplateBitmap(cropped: Bitmap, name: String) {
        val id = UUID.randomUUID().toString(); val dir = File(filesDir, "templates").apply { mkdirs() }; val file = File(dir, "$id.png")
        FileOutputStream(file).use { cropped.compress(Bitmap.CompressFormat.PNG, 100, it) }
        val item = JSONObject().apply { put("id", id); put("name", name); put("uri", Uri.fromFile(file).toString()); put("previewUri", Uri.fromFile(file).toString()); put("width", cropped.width); put("height", cropped.height) }
        val prefs = getSharedPreferences("screen_detector", 0); val array = JSONArray(prefs.getString("templates", "[]") ?: "[]"); array.put(item); prefs.edit().putString("templates", array.toString()).apply()
        sendBroadcast(Intent(ScreenDetectorModule.BROADCAST_TEMPLATE_SAVED).setPackage(packageName).apply { putExtra("id", id); putExtra("name", name); putExtra("uri", Uri.fromFile(file).toString()); putExtra("previewUri", Uri.fromFile(file).toString()); putExtra("width", cropped.width); putExtra("height", cropped.height) })
    }

    private fun saveRegion(rect: Rect) { getSharedPreferences("screen_detector", 0).edit().putInt("regionLeft", rect.left).putInt("regionTop", rect.top).putInt("regionRight", rect.right).putInt("regionBottom", rect.bottom).apply() }

    private fun startLoop() { if (detecting) return; if (!OpenCVLoader.initDebug()) return broadcastError("OpenCV n’est pas disponible") ; detecting = true; sendBroadcast(Intent(ScreenDetectorModule.BROADCAST_DETECTION_STARTED).setPackage(packageName)); handler.post(detectRunnable) }

    private val detectRunnable = object : Runnable { override fun run() { if (!detecting) return; detectOnce(); handler.postDelayed(this, delayMs.toLong().coerceAtLeast(100)) } }

    private fun detectOnce() {
        if (targetText.isNotBlank()) {
            detectTextOnce()
            return
        }
        val id = templateId ?: return; val item = findTemplate(id) ?: return; val file = File(Uri.parse(item.optString("uri")).path ?: return); val template = BitmapFactory.decodeFile(file.path) ?: return; val screen = latestBitmap() ?: return
        val region = Rect(getSharedPreferences("screen_detector", 0).getInt("regionLeft", 0), getSharedPreferences("screen_detector", 0).getInt("regionTop", 0), getSharedPreferences("screen_detector", 0).getInt("regionRight", screen.width), getSharedPreferences("screen_detector", 0).getInt("regionBottom", screen.height)); val scene = crop(screen, region) ?: return
        val a = Mat(); val b = Mat(); val result = Mat(); Utils.bitmapToMat(template, a); Utils.bitmapToMat(scene, b); Imgproc.cvtColor(a, a, Imgproc.COLOR_RGBA2GRAY); Imgproc.cvtColor(b, b, Imgproc.COLOR_RGBA2GRAY)
        if (b.width() < a.width() || b.height() < a.height()) { a.release(); b.release(); return }
        Imgproc.matchTemplate(b, a, result, Imgproc.TM_CCOEFF_NORMED); val mm = Core.minMaxLoc(result); val found = mm.maxVal >= threshold; val x = if (found) region.left + mm.maxLoc.x.roundToInt() + template.width / 2 else -1; val y = if (found) region.top + mm.maxLoc.y.roundToInt() + template.height / 2 else -1
        broadcastResult(found, mm.maxVal, x, y, null); if (found && clickOnMatch && System.currentTimeMillis() - lastClick >= delayMs) { lastClick = System.currentTimeMillis(); ScreenAccessibilityService.tap(x, y) }; a.release(); b.release(); result.release()
    }

    private fun detectTextOnce() {
        if (ocrBusy) return
        val screen = latestBitmap() ?: return
        val prefs = getSharedPreferences("screen_detector", 0)
        val region = Rect(
            prefs.getInt("regionLeft", 0),
            prefs.getInt("regionTop", 0),
            prefs.getInt("regionRight", screen.width),
            prefs.getInt("regionBottom", screen.height)
        )
        val scene = crop(screen, region)
        if (scene == null) { screen.recycle(); return }
        ocrBusy = true
        val requested = normalizeText(targetText)
        textRecognizer.process(InputImage.fromBitmap(scene, 0))
            .addOnSuccessListener { result ->
                var matchedText: String? = null
                var matchedBox: Rect? = null
                for (block in result.textBlocks) {
                    for (line in block.lines) {
                        if (normalizeText(line.text).contains(requested)) {
                            matchedText = line.text
                            matchedBox = line.boundingBox
                            break
                        }
                        for (element in line.elements) {
                            if (normalizeText(element.text).contains(requested)) {
                                matchedText = element.text
                                matchedBox = element.boundingBox
                                break
                            }
                        }
                        if (matchedText != null) break
                    }
                    if (matchedText != null) break
                }
                val found = matchedText != null && matchedBox != null
                val box = matchedBox
                val x = if (found) region.left + (box!!.left + box.right) / 2 else -1
                val y = if (found) region.top + (box!!.top + box.bottom) / 2 else -1
                broadcastResult(found, if (found) 1.0 else 0.0, x, y, matchedText ?: targetText)
                if (found && clickOnMatch && System.currentTimeMillis() - lastClick >= delayMs) {
                    lastClick = System.currentTimeMillis()
                    ScreenAccessibilityService.tap(x, y)
                }
            }
            .addOnFailureListener { broadcastError("OCR impossible : ${it.message ?: "erreur de reconnaissance"}") }
            .addOnCompleteListener {
                ocrBusy = false
                scene.recycle()
                screen.recycle()
            }
    }

    private fun normalizeText(value: String): String = value.trim().replace(Regex("\\s+"), " ").lowercase()

    private fun findTemplate(id: String): JSONObject? { val array = JSONArray(getSharedPreferences("screen_detector", 0).getString("templates", "[]") ?: "[]"); for (i in 0 until array.length()) if (array.getJSONObject(i).optString("id") == id) return array.getJSONObject(i); return null }
    private fun broadcastResult(found: Boolean, score: Double, x: Int, y: Int, text: String?) { sendBroadcast(Intent(ScreenDetectorModule.BROADCAST_DETECTION_RESULT).setPackage(packageName).apply { putExtra("found", found); putExtra("score", score); putExtra("x", x); putExtra("y", y); if (text != null) putExtra("text", text) }) }
    private fun broadcastError(message: String) { sendBroadcast(Intent(ScreenDetectorModule.BROADCAST_ERROR).setPackage(packageName).putExtra("message", message)) }
    private fun stopDetection() { detecting = false; handler.removeCallbacks(detectRunnable); sendBroadcast(Intent(ScreenDetectorModule.BROADCAST_DETECTION_STOPPED).setPackage(packageName)); stopCapture(); stopSelf() }
    private fun stopCapture() { virtualDisplay?.release(); reader?.close(); projection?.stop(); virtualDisplay = null; reader = null; projection = null }
    private fun removeOverlay() {
        overlay?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        overlay = null
        overlayParams = null
    }
    override fun onDestroy() { detecting = false; handler.removeCallbacksAndMessages(null); removeOverlay(); stopCapture(); textRecognizer.close(); super.onDestroy() }
    override fun onBind(intent: Intent?): IBinder? = null
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun channel() { if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Détection d’écran", NotificationManager.IMPORTANCE_LOW)) }
    private fun notification(text: String) = NotificationCompat.Builder(this, CHANNEL).setContentTitle("Image Detector").setContentText(text).setSmallIcon(android.R.drawable.ic_menu_camera).setOngoing(true).build()

    private inner class SelectionOverlay(context: Context, private val capture: () -> Unit) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val check = Paint(Paint.ANTI_ALIAS_FLAG)
        var selectionRect = Rect(
            (this@ScreenCaptureService.width * 0.2f).roundToInt(),
            (this@ScreenCaptureService.height * 0.25f).roundToInt(),
            (this@ScreenCaptureService.width * 0.8f).roundToInt(),
            (this@ScreenCaptureService.height * 0.65f).roundToInt()
        )
        private var downX = 0f; private var downY = 0f; private var startRect = Rect(); private var touchMode = 0; private var sized = false

        init { setLayerType(View.LAYER_TYPE_SOFTWARE, null); check.color = Color.WHITE; check.textSize = dp(34).toFloat() }

        override fun onSizeChanged(w: Int, h: Int, oldW: Int, oldH: Int) {
            super.onSizeChanged(w, h, oldW, oldH)
            if (!sized && w > 0 && h > 0) {
                selectionRect = Rect((w * 0.2f).roundToInt(), (h * 0.25f).roundToInt(), (w * 0.8f).roundToInt(), (h * 0.65f).roundToInt())
                sized = true
            }
        }

        override fun onDraw(c: Canvas) {
            paint.style = Paint.Style.FILL; paint.color = Color.argb(55, 0, 0, 0); c.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
            paint.style = Paint.Style.STROKE; paint.strokeWidth = dp(3).toFloat(); paint.color = Color.WHITE; c.drawRect(selectionRect, paint)
            paint.style = Paint.Style.FILL; paint.color = Color.rgb(16, 185, 129); c.drawCircle((selectionRect.right + dp(42)).toFloat(), (selectionRect.top - dp(12)).toFloat(), dp(30).toFloat(), paint)
            c.drawText("✓", selectionRect.right + dp(30).toFloat(), selectionRect.top - dp(1).toFloat(), check)
            paint.color = Color.WHITE
            listOf(Point(selectionRect.left, selectionRect.top), Point(selectionRect.right, selectionRect.top), Point(selectionRect.left, selectionRect.bottom), Point(selectionRect.right, selectionRect.bottom)).forEach { c.drawCircle(it.x.toFloat(), it.y.toFloat(), dp(14).toFloat(), paint) }
        }

        override fun onTouchEvent(e: MotionEvent): Boolean {
            val x = e.x; val y = e.y
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { downX = x; downY = y; startRect = Rect(selectionRect); if (kotlin.math.hypot((x - (selectionRect.right + dp(42))).toDouble(), (y - (selectionRect.top - dp(12))).toDouble()) < dp(45)) { capture(); return true }; touchMode = corner(x, y); return true }
                MotionEvent.ACTION_MOVE -> { val dx = x - downX; val dy = y - downY; if (touchMode == 0) selectionRect = Rect((startRect.left + dx).roundToInt(), (startRect.top + dy).roundToInt(), (startRect.right + dx).roundToInt(), (startRect.bottom + dy).roundToInt()) else resize(touchMode, x, y); invalidate(); return true }
                MotionEvent.ACTION_UP -> return true
            }
            return true
        }

        private fun corner(x: Float, y: Float): Int { if (kotlin.math.hypot((x - selectionRect.left).toDouble(), (y - selectionRect.top).toDouble()) < dp(40)) return 1; if (kotlin.math.hypot((x - selectionRect.right).toDouble(), (y - selectionRect.top).toDouble()) < dp(40)) return 2; if (kotlin.math.hypot((x - selectionRect.left).toDouble(), (y - selectionRect.bottom).toDouble()) < dp(40)) return 3; if (kotlin.math.hypot((x - selectionRect.right).toDouble(), (y - selectionRect.bottom).toDouble()) < dp(40)) return 4; return 0 }
        private fun resize(corner: Int, x: Float, y: Float) { if (corner == 1) { selectionRect.left = x.roundToInt(); selectionRect.top = y.roundToInt() }; if (corner == 2) { selectionRect.right = x.roundToInt(); selectionRect.top = y.roundToInt() }; if (corner == 3) { selectionRect.left = x.roundToInt(); selectionRect.bottom = y.roundToInt() }; if (corner == 4) { selectionRect.right = x.roundToInt(); selectionRect.bottom = y.roundToInt() }; selectionRect.sort() }
    }
}
