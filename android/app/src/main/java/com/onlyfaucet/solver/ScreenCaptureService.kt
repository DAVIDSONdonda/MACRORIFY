package com.onlyfaucet.solver

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat

class ScreenCaptureService : Service() {
    companion object {
        private const val CHANNEL_ID = "screen_detector_channel"
        private const val NOTIFICATION_ID = 4101
    }

    private var windowManager: WindowManager? = null
    private var selectionOverlay: SelectionOverlay? = null
    private var overlayParams: WindowManager.LayoutParams? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        startForeground(NOTIFICATION_ID, notification("Prêt"))
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ScreenDetectorModule.ACTION_CAPTURE_TEMPLATE -> {
                showSelectionOverlay("Sélectionner l’image modèle")
                update("Ajustez le cadre puis appuyez sur Capturer")
            }
            ScreenDetectorModule.ACTION_CAPTURE_REGION -> {
                showSelectionOverlay("Sélectionner la zone de recherche")
                update("Ajustez le cadre puis appuyez sur Capturer")
            }
            ScreenDetectorModule.ACTION_START_DETECTION -> update("Détection active")
            ScreenDetectorModule.ACTION_STOP_DETECTION -> {
                removeSelectionOverlay()
                update("Détection arrêtée")
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun showSelectionOverlay(title: String) {
        removeSelectionOverlay()

        val overlay = SelectionOverlay(this, title,
            onCapture = {
                removeSelectionOverlay()
                update("Cadre confirmé — capture MediaProjection à connecter")
            },
            onCancel = {
                removeSelectionOverlay()
                update("Sélection annulée")
            }
        )

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            dp(300), dp(280), type,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.CENTER
            x = 0
            y = 0
        }

        selectionOverlay = overlay
        overlayParams = params
        windowManager?.addView(overlay, params)
    }

    private fun removeSelectionOverlay() {
        selectionOverlay?.let { view ->
            try { windowManager?.removeView(view) } catch (_: Exception) { }
        }
        selectionOverlay = null
        overlayParams = null
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun notification(text: String): Notification = NotificationCompat.Builder(this, CHANNEL_ID)
        .setContentTitle("Image Detector")
        .setContentText(text)
        .setSmallIcon(android.R.drawable.ic_menu_camera)
        .setOngoing(true)
        .build()

    private fun update(text: String) {
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(text))
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Détection d’écran", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    private inner class SelectionOverlay(
        context: Context,
        title: String,
        private val onCapture: () -> Unit,
        private val onCancel: () -> Unit
    ) : FrameLayout(context) {
        private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(16, 185, 129)
            style = Paint.Style.STROKE
            strokeWidth = dp(2).toFloat()
        }
        private var resizing = false
        private var moving = false
        private var lastRawX = 0f
        private var lastRawY = 0f

        init {
            setWillNotDraw(false)
            setBackgroundColor(Color.argb(35, 16, 185, 129))
            val content = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(12), dp(10), dp(12), dp(10))
            }
            val label = TextView(context).apply {
                text = title
                setTextColor(Color.WHITE)
                textSize = 14f
                setBackgroundColor(Color.argb(190, 15, 23, 42))
                setPadding(dp(8), dp(6), dp(8), dp(6))
            }
            val buttons = LinearLayout(context).apply {
                gravity = Gravity.CENTER
            }
            val capture = Button(context).apply {
                text = "✓ Capturer"
                setOnClickListener { onCapture() }
            }
            val cancel = Button(context).apply {
                text = "✕ Annuler"
                setOnClickListener { onCancel() }
            }
            buttons.addView(capture, LinearLayout.LayoutParams(0, dp(48), 1f))
            buttons.addView(cancel, LinearLayout.LayoutParams(0, dp(48), 1f))
            content.addView(label, LinearLayout.LayoutParams(-1, dp(48)))
            content.addView(View(context), LinearLayout.LayoutParams(1, 0, 1f))
            content.addView(buttons, LinearLayout.LayoutParams(-1, dp(52)))
            addView(content, LayoutParams(-1, -1))
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val selectionBottom = height - dp(60)
            canvas.drawRect(1f, 1f, width - 1f, selectionBottom.toFloat(), borderPaint)
            val handlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
            canvas.drawCircle((width - dp(10)).toFloat(), (selectionBottom - dp(10)).toFloat(), dp(5).toFloat(), handlePaint)
        }

        override fun onTouchEvent(event: MotionEvent): Boolean {
            val selectionBottom = height - dp(60)
            val nearHandle = event.x > width - dp(45) &&
                event.y > selectionBottom - dp(45) &&
                event.y < selectionBottom + dp(10)
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    lastRawX = event.rawX; lastRawY = event.rawY
                    resizing = nearHandle
                    moving = !nearHandle
                    return true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - lastRawX).toInt()
                    val dy = (event.rawY - lastRawY).toInt()
                    val params = overlayParams ?: return true
                    if (resizing) {
                        params.width = (params.width + dx).coerceIn(dp(160), dp(900))
                        params.height = (params.height + dy).coerceIn(dp(220), dp(900))
                    } else if (moving) {
                        params.x += dx
                        params.y += dy
                    }
                    windowManager?.updateViewLayout(this, params)
                    lastRawX = event.rawX; lastRawY = event.rawY
                    return true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    resizing = false; moving = false
                    return true
                }
            }
            return true
        }
    }
}
