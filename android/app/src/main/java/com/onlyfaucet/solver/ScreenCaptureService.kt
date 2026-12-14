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
    private var confirmButton: Button? = null
    private var confirmButtonParams: WindowManager.LayoutParams? = null
    private val handler = Handler(Looper.getMainLooper())
    private var detecting = false
    private var templateId: String? = null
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
                templateId = intent.getStringExtra("templateId"); threshold = intent.getDoubleExtra("threshold", .8); delayMs = intent.getIntExtra("delayMs", 1000); clickOnMatch = intent.getBooleanExtra("clickOnMatch", true)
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
            val metrics = resources.displayMetrics; width = metrics.widthPixels; height = metrics.heightPixels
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
        overlayParams = WindowManager.LayoutParams(dp(320), dp(280), type, WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL, PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.START; x = (width - dp(320)) / 2; y = (height - dp(280)) / 2 }
        wm.addView(overlay, overlayParams)
        confirmButton = Button(this).apply {
            text = "✓"
            contentDescription = "Valider la capture"
            setOnClickListener { captureSelection(template, name) }
        }
        confirmButtonParams = WindowManager.LayoutParams(dp(52), dp(52), type, WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.START
            x = overlayParams!!.x + (overlayParams!!.width - dp(52)) / 2
            y = overlayParams!!.y + overlayParams!!.height + dp(8)
        }
        wm.addView(confirmButton, confirmButtonParams)
    }

    private fun captureSelection(template: Boolean, name: String) {
        // Mémoriser la zone puis retirer immédiatement l’overlay : son titre,
        // son cadre et ses boutons ne doivent jamais apparaître dans l’image.
        val rect = currentRect()
        removeOverlay()
        if (!template) {
            saveRegion(rect)
            return
        }
        // Laisser le temps à MediaProjection de recevoir une image sans overlay.
        handler.postDelayed({ saveTemplate(rect, name) }, 300)
    }

    private fun currentRect(): Rect { val p = overlayParams!!; return Rect(p.x, p.y, p.x + p.width, p.y + p.height) }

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

    private fun saveTemplate(rect: Rect, name: String) {
        val bitmap = latestBitmap() ?: return broadcastError("Capture d’écran indisponible")
        val cropped = crop(bitmap, screenRectToBitmap(rect, bitmap)) ?: return broadcastError("Zone invalide")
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
        val id = templateId ?: return; val item = findTemplate(id) ?: return; val file = File(Uri.parse(item.optString("uri")).path ?: return); val template = BitmapFactory.decodeFile(file.path) ?: return; val screen = latestBitmap() ?: return
        val region = Rect(getSharedPreferences("screen_detector", 0).getInt("regionLeft", 0), getSharedPreferences("screen_detector", 0).getInt("regionTop", 0), getSharedPreferences("screen_detector", 0).getInt("regionRight", screen.width), getSharedPreferences("screen_detector", 0).getInt("regionBottom", screen.height)); val scene = crop(screen, region) ?: return
        val a = Mat(); val b = Mat(); val result = Mat(); Utils.bitmapToMat(template, a); Utils.bitmapToMat(scene, b); Imgproc.cvtColor(a, a, Imgproc.COLOR_RGBA2GRAY); Imgproc.cvtColor(b, b, Imgproc.COLOR_RGBA2GRAY)
        if (b.width() < a.width() || b.height() < a.height()) { a.release(); b.release(); return }
        Imgproc.matchTemplate(b, a, result, Imgproc.TM_CCOEFF_NORMED); val mm = Core.minMaxLoc(result); val found = mm.maxVal >= threshold; val x = if (found) region.left + mm.maxLoc.x.roundToInt() + template.width / 2 else -1; val y = if (found) region.top + mm.maxLoc.y.roundToInt() + template.height / 2 else -1
        broadcastResult(found, mm.maxVal, x, y); if (found && clickOnMatch && System.currentTimeMillis() - lastClick >= delayMs) { lastClick = System.currentTimeMillis(); ScreenAccessibilityService.tap(x, y) }; a.release(); b.release(); result.release()
    }

    private fun findTemplate(id: String): JSONObject? { val array = JSONArray(getSharedPreferences("screen_detector", 0).getString("templates", "[]") ?: "[]"); for (i in 0 until array.length()) if (array.getJSONObject(i).optString("id") == id) return array.getJSONObject(i); return null }
    private fun broadcastResult(found: Boolean, score: Double, x: Int, y: Int) { sendBroadcast(Intent(ScreenDetectorModule.BROADCAST_DETECTION_RESULT).setPackage(packageName).apply { putExtra("found", found); putExtra("score", score); putExtra("x", x); putExtra("y", y) }) }
    private fun broadcastError(message: String) { sendBroadcast(Intent(ScreenDetectorModule.BROADCAST_ERROR).setPackage(packageName).putExtra("message", message)) }
    private fun stopDetection() { detecting = false; handler.removeCallbacks(detectRunnable); sendBroadcast(Intent(ScreenDetectorModule.BROADCAST_DETECTION_STOPPED).setPackage(packageName)); stopCapture(); stopSelf() }
    private fun stopCapture() { virtualDisplay?.release(); reader?.close(); projection?.stop(); virtualDisplay = null; reader = null; projection = null }
    private fun removeOverlay() {
        confirmButton?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        confirmButton = null
        confirmButtonParams = null
        overlay?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        overlay = null
        overlayParams = null
    }
    override fun onDestroy() { detecting = false; handler.removeCallbacksAndMessages(null); removeOverlay(); stopCapture(); super.onDestroy() }
    override fun onBind(intent: Intent?): IBinder? = null
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun channel() { if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Détection d’écran", NotificationManager.IMPORTANCE_LOW)) }
    private fun notification(text: String) = NotificationCompat.Builder(this, CHANNEL).setContentTitle("Image Detector").setContentText(text).setSmallIcon(android.R.drawable.ic_menu_camera).setOngoing(true).build()

    private inner class SelectionOverlay(context: Context, private val capture: () -> Unit) : FrameLayout(context) {
        private var lastX = 0f; private var lastY = 0f; private var resizing = false
        init { setWillNotDraw(false); setBackgroundColor(Color.argb(35, 16, 185, 129)); setClipChildren(false) }
        override fun onDraw(c: Canvas) { super.onDraw(c); val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(16, 185, 129); style = Paint.Style.STROKE; strokeWidth = dp(2).toFloat() }; c.drawRect(1f, 1f, width - 1f, height - 1f, p); c.drawCircle((width - dp(10)).toFloat(), (height - dp(10)).toFloat(), dp(5).toFloat(), Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }) }
        override fun onTouchEvent(e: MotionEvent): Boolean { val handle = e.x > width - dp(45) && e.y > height - dp(45); when (e.actionMasked) { MotionEvent.ACTION_DOWN -> { lastX = e.rawX; lastY = e.rawY; resizing = handle; return true }; MotionEvent.ACTION_MOVE -> { val p = overlayParams ?: return true; val dx = (e.rawX - lastX).toInt(); val dy = (e.rawY - lastY).toInt(); if (resizing) { p.width = (p.width + dx).coerceAtLeast(1).coerceAtMost((this@ScreenCaptureService.width - p.x).coerceAtLeast(1)); p.height = (p.height + dy).coerceAtLeast(1).coerceAtMost((this@ScreenCaptureService.height - p.y).coerceAtLeast(1)) } else { p.x += dx; p.y += dy }; wm.updateViewLayout(this, p); confirmButtonParams?.let { button -> button.x = p.x + (p.width - dp(52)) / 2; button.y = p.y + p.height + dp(8); confirmButton?.let { wm.updateViewLayout(it, button) } }; lastX = e.rawX; lastY = e.rawY; return true }; MotionEvent.ACTION_UP -> { resizing = false; return true } }; return true }
    }
}
