package com.onlyfaucet.solver

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONArray
import org.json.JSONObject

class ScreenDetectorModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    companion object {
        const val NAME = "ScreenDetector"
        const val REQUEST_MEDIA_PROJECTION = 7401
        const val ACTION_CAPTURE_TEMPLATE = "com.onlyfaucet.solver.CAPTURE_TEMPLATE"
        const val ACTION_CAPTURE_REGION = "com.onlyfaucet.solver.CAPTURE_REGION"
        const val ACTION_START_DETECTION = "com.onlyfaucet.solver.START_DETECTION"
        const val ACTION_STOP_DETECTION = "com.onlyfaucet.solver.STOP_DETECTION"
        const val ACTION_OPEN_ACCESSIBILITY = "com.onlyfaucet.solver.OPEN_ACCESSIBILITY"
        const val BROADCAST_TEMPLATE_SAVED = "com.onlyfaucet.solver.TEMPLATE_SAVED"
        const val BROADCAST_DETECTION_RESULT = "com.onlyfaucet.solver.DETECTION_RESULT"
        const val BROADCAST_DETECTION_STARTED = "com.onlyfaucet.solver.DETECTION_STARTED"
        const val BROADCAST_DETECTION_STOPPED = "com.onlyfaucet.solver.DETECTION_STOPPED"
        const val BROADCAST_ERROR = "com.onlyfaucet.solver.DETECTOR_ERROR"
        const val EVENT_TEMPLATE_SAVED = "templateSaved"
        const val EVENT_TEMPLATES_LOADED = "templatesLoaded"
        const val EVENT_DETECTION_RESULT = "detectionResult"
        const val EVENT_DETECTION_STARTED = "detectionStarted"
        const val EVENT_DETECTION_STOPPED = "detectionStopped"
        const val EVENT_ERROR = "detectorError"
    }

    private val preferences by lazy { context.getSharedPreferences("screen_detector", Context.MODE_PRIVATE) }
    private var pendingAction: String? = null
    private var pendingTemplateName: String = "Image"
    private var pendingDetectionIntent: Intent? = null
    private var lastProjectionCode: Int? = null
    private var lastProjectionData: Intent? = null

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                BROADCAST_TEMPLATE_SAVED -> emit(EVENT_TEMPLATE_SAVED, Arguments.createMap().apply {
                    putMap("template", Arguments.createMap().apply {
                        putString("id", intent.getStringExtra("id"))
                        putString("name", intent.getStringExtra("name"))
                        putString("uri", intent.getStringExtra("uri"))
                        putString("previewUri", intent.getStringExtra("previewUri"))
                        putInt("width", intent.getIntExtra("width", 0))
                        putInt("height", intent.getIntExtra("height", 0))
                    })
                })
                BROADCAST_DETECTION_RESULT -> emit(EVENT_DETECTION_RESULT, Arguments.createMap().apply {
                    putBoolean("found", intent.getBooleanExtra("found", false))
                    putDouble("score", intent.getDoubleExtra("score", 0.0))
                    putInt("x", intent.getIntExtra("x", -1))
                    putInt("y", intent.getIntExtra("y", -1))
                    putString("text", intent.getStringExtra("text"))
                })
                BROADCAST_DETECTION_STARTED -> emit(EVENT_DETECTION_STARTED, null)
                BROADCAST_DETECTION_STOPPED -> emit(EVENT_DETECTION_STOPPED, null)
                BROADCAST_ERROR -> emit(EVENT_ERROR, Arguments.createMap().apply {
                    putString("message", intent.getStringExtra("message") ?: "Erreur de détection")
                })
            }
        }
    }

    init {
        val filter = IntentFilter().apply {
            addAction(BROADCAST_TEMPLATE_SAVED); addAction(BROADCAST_DETECTION_RESULT)
            addAction(BROADCAST_DETECTION_STARTED); addAction(BROADCAST_DETECTION_STOPPED); addAction(BROADCAST_ERROR)
        }
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        else @Suppress("DEPRECATION") context.registerReceiver(receiver, filter)
        context.addActivityEventListener(object : com.facebook.react.bridge.ActivityEventListener {
            override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
                if (requestCode != REQUEST_MEDIA_PROJECTION) return
                if (resultCode != Activity.RESULT_OK || data == null) {
                    pendingDetectionIntent = null
                    emitError("Autorisation de capture d’écran refusée")
                    return
                }
                lastProjectionCode = resultCode
                lastProjectionData = data
                val action = pendingAction
                if (action != null) {
                    startCaptureService(action, pendingTemplateName, resultCode, data)
                    pendingAction = null
                }
                pendingDetectionIntent?.let { detectionIntent ->
                    detectionIntent.putExtra("projectionCode", resultCode)
                    detectionIntent.putExtra("projectionData", data)
                    startIntent(detectionIntent)
                    pendingDetectionIntent = null
                }
            }
            override fun onNewIntent(intent: Intent) = Unit
        })
    }

    override fun getName(): String = NAME
    @ReactMethod fun addListener(eventName: String) = Unit
    @ReactMethod fun removeListeners(count: Int) = Unit

    @ReactMethod
    fun getTemplates(promise: Promise) { try { promise.resolve(readTemplates()) } catch (e: Exception) { promise.reject("TEMPLATES_READ_ERROR", e.message, e) } }

    @ReactMethod
    fun renameTemplate(templateId: String, name: String, promise: Promise) {
        try {
            val array = JSONArray(preferences.getString("templates", "[]") ?: "[]")
            for (i in 0 until array.length()) {
                val item = array.getJSONObject(i)
                if (item.optString("id") == templateId) item.put("name", name)
            }
            preferences.edit().putString("templates", array.toString()).apply()
            promise.resolve(null)
        } catch (e: Exception) { promise.reject("TEMPLATE_RENAME_ERROR", e.message, e) }
    }

    @ReactMethod
    fun getTexts(promise: Promise) { try { promise.resolve(preferences.getString("texts", "[]") ?: "[]") } catch (e: Exception) { promise.reject("TEXTS_READ_ERROR", e.message, e) } }

    @ReactMethod
    fun saveTexts(json: String, promise: Promise) {
        try { JSONArray(json); preferences.edit().putString("texts", json).apply(); promise.resolve(null) }
        catch (e: Exception) { promise.reject("TEXTS_SAVE_ERROR", e.message, e) }
    }

    @ReactMethod
    fun startTemplateCapture(options: ReadableMap, promise: Promise) {
        if (!checkOverlay(promise)) return
        pendingTemplateName = if (options.hasKey("name")) options.getString("name") ?: "Image" else "Image"
        pendingAction = ACTION_CAPTURE_TEMPLATE
        ensureProjection(promise)
    }

    @ReactMethod
    fun startSearchRegionCapture(promise: Promise) {
        if (!checkOverlay(promise)) return
        pendingTemplateName = ""
        pendingAction = ACTION_CAPTURE_REGION
        ensureProjection(promise)
    }

    @ReactMethod
    fun startDetection(options: ReadableMap, promise: Promise) {
        val templateId = if (options.hasKey("templateId")) options.getString("templateId") else null
        val targetText = if (options.hasKey("targetText")) options.getString("targetText")?.trim().orEmpty() else ""
        if (templateId.isNullOrBlank() && targetText.isBlank()) { promise.reject("DETECTION_TARGET_REQUIRED", "Sélectionnez une image ou saisissez un texte."); return }
        val intent = Intent(context, ScreenCaptureService::class.java).apply {
            action = ACTION_START_DETECTION
            putExtra("templateId", templateId ?: "")
            putExtra("targetText", targetText)
            putExtra("threshold", if (options.hasKey("threshold")) options.getDouble("threshold") else 0.8)
            putExtra("delayMs", if (options.hasKey("delayMs")) options.getInt("delayMs") else 1000)
            putExtra("clickOnMatch", if (options.hasKey("clickOnMatch")) options.getBoolean("clickOnMatch") else true)
        }
        if (lastProjectionCode != null && lastProjectionData != null) {
            intent.putExtra("projectionCode", lastProjectionCode!!)
            intent.putExtra("projectionData", lastProjectionData)
            startIntent(intent)
            promise.resolve(null)
            return
        }
        val activity = context.currentActivity
        if (activity == null) { promise.reject("NO_ACTIVITY", "Aucune activité Android active."); return }
        pendingDetectionIntent = intent
        val manager = activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as android.media.projection.MediaProjectionManager
        activity.startActivityForResult(manager.createScreenCaptureIntent(), REQUEST_MEDIA_PROJECTION)
        promise.resolve(null)
    }

    @ReactMethod
    fun stopDetection(promise: Promise) { startIntent(Intent(context, ScreenCaptureService::class.java).setAction(ACTION_STOP_DETECTION)); promise.resolve(null) }

    @ReactMethod
    fun openAccessibilitySettings(promise: Promise) {
        context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); promise.resolve(null)
    }

    @ReactMethod
    fun deleteTemplate(templateId: String, promise: Promise) {
        val remaining = Arguments.createArray(); val current = readTemplates()
        for (i in 0 until current.size()) { val item = current.getMap(i) ?: continue; if (item.getString("id") != templateId) remaining.pushMap(item) }
        preferences.edit().putString("templates", arrayToJson(remaining)).apply(); promise.resolve(null)
    }

    private fun ensureProjection(promise: Promise) {
        if (lastProjectionCode != null && lastProjectionData != null) {
            startCaptureService(pendingAction!!, pendingTemplateName, lastProjectionCode!!, lastProjectionData!!); pendingAction = null; promise.resolve(null); return
        }
        val activity = context.currentActivity
        if (activity == null) { promise.reject("NO_ACTIVITY", "Aucune activité Android active."); return }
        val manager = activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as android.media.projection.MediaProjectionManager
        activity.startActivityForResult(manager.createScreenCaptureIntent(), REQUEST_MEDIA_PROJECTION)
        promise.resolve(null)
    }

    private fun startCaptureService(action: String, name: String, code: Int, data: Intent) {
        val intent = Intent(context, ScreenCaptureService::class.java).apply {
            this.action = action; putExtra("templateName", name); putExtra("projectionCode", code); putExtra("projectionData", data)
        }
        startIntent(intent)
    }

    private fun startIntent(intent: Intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ContextCompat.startForegroundService(context, intent) else context.startService(intent)
    }

    private fun checkOverlay(promise: Promise): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
            context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            promise.reject("OVERLAY_PERMISSION_REQUIRED", "Autorisez l’affichage par-dessus les autres applications."); return false
        }
        return true
    }

    private fun emitError(message: String) = emit(EVENT_ERROR, Arguments.createMap().apply { putString("message", message) })
    private fun emit(name: String, payload: WritableMap?) = context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(name, payload)

    private fun readTemplates(): com.facebook.react.bridge.WritableArray {
        val result = Arguments.createArray(); val array = JSONArray(preferences.getString("templates", "[]") ?: "[]")
        for (i in 0 until array.length()) { val item = array.getJSONObject(i); result.pushMap(Arguments.createMap().apply {
            putString("id", item.optString("id")); putString("name", item.optString("name")); putString("uri", item.optString("uri")); putString("previewUri", item.optString("previewUri")); putInt("width", item.optInt("width")); putInt("height", item.optInt("height"))
        }) }
        return result
    }

    private fun arrayToJson(array: ReadableArray): String {
        val result = JSONArray(); for (i in 0 until array.size()) { val item = array.getMap(i) ?: continue; result.put(JSONObject().apply {
            put("id", item.getString("id")); put("name", item.getString("name")); put("uri", item.getString("uri")); put("previewUri", item.getString("previewUri")); put("width", item.getInt("width")); put("height", item.getInt("height"))
        }) }; return result.toString()
    }
}
