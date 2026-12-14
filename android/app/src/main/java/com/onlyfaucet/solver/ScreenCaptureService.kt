package com.onlyfaucet.solver

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

class ScreenCaptureService : Service() {
    companion object { private const val CHANNEL_ID = "screen_detector_channel"; private const val NOTIFICATION_ID = 4101 }

    override fun onCreate() {
        super.onCreate(); createNotificationChannel(); startForeground(NOTIFICATION_ID, notification("Détection prête"))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ScreenDetectorModule.ACTION_CAPTURE_TEMPLATE -> update("Sélection du modèle")
            ScreenDetectorModule.ACTION_CAPTURE_REGION -> update("Sélection de la zone de recherche")
            ScreenDetectorModule.ACTION_START_DETECTION -> update("Détection active")
            ScreenDetectorModule.ACTION_STOP_DETECTION -> { update("Détection arrêtée"); stopSelf() }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun notification(text: String): Notification = NotificationCompat.Builder(this, CHANNEL_ID)
        .setContentTitle("Image Detector").setContentText(text)
        .setSmallIcon(android.R.drawable.ic_menu_camera).setOngoing(true).build()

    private fun update(text: String) { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(text)) }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL_ID, "Détection d’écran", NotificationManager.IMPORTANCE_LOW))
    }
}
