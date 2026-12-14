package com.onlyfaucet.solver

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONArray
import org.json.JSONObject

class ScreenDetectorModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    companion object {
        const val NAME = "ScreenDetector"
        const val ACTION_CAPTURE_TEMPLATE = "com.onlyfaucet.solver.CAPTURE_TEMPLATE"
        const val ACTION_CAPTURE_REGION = "com.onlyfaucet.solver.CAPTURE_REGION"
        const val ACTION_START_DETECTION = "com.onlyfaucet.solver.START_DETECTION"
        const val ACTION_STOP_DETECTION = "com.onlyfaucet.solver.STOP_DETECTION"
        const val EVENT_TEMPLATE_SAVED = "templateSaved"
        const val EVENT_TEMPLATES_LOADED = "templatesLoaded"
        const val EVENT_DETECTION_RESULT = "detectionResult"
        const val EVENT_DETECTION_STARTED = "detectionStarted"
        const val EVENT_DETECTION_STOPPED = "detectionStopped"
        const val EVENT_ERROR = "detectorError"
    }

    private val preferences by lazy { reactContext.getSharedPreferences("screen_detector", 0) }
    override fun getName(): String = NAME

    @ReactMethod
    fun addListener(eventName: String) {
        // Requis par NativeEventEmitter. Les événements sont émis par emit().
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Requis par NativeEventEmitter.
    }

    @ReactMethod
    fun getTemplates(promise: Promise) {
        try { promise.resolve(readTemplates()) }
        catch (error: Exception) { promise.reject("TEMPLATES_READ_ERROR", error.message, error) }
    }

    @ReactMethod
    fun startTemplateCapture(options: ReadableMap, promise: Promise) {
        if (!hasOverlayPermission()) {
            openOverlaySettings()
            promise.reject("OVERLAY_PERMISSION_REQUIRED", "Autorisez l'affichage par-dessus les autres applications.")
            return
        }
        val name = if (options.hasKey("name")) options.getString("name") else "Image"
        startService(Intent(ACTION_CAPTURE_TEMPLATE).putExtra("templateName", name ?: "Image"))
        promise.resolve(null)
    }

    @ReactMethod
    fun startSearchRegionCapture(promise: Promise) {
        if (!hasOverlayPermission()) {
            openOverlaySettings()
            promise.reject("OVERLAY_PERMISSION_REQUIRED", "Autorisez l'affichage par-dessus les autres applications.")
            return
        }
        startService(Intent(ACTION_CAPTURE_REGION))
        promise.resolve(null)
    }

    @ReactMethod
    fun startDetection(options: ReadableMap, promise: Promise) {
        val intent = Intent(ACTION_START_DETECTION)
        if (options.hasKey("templateId")) intent.putExtra("templateId", options.getString("templateId"))
        if (options.hasKey("threshold")) intent.putExtra("threshold", options.getDouble("threshold"))
        if (options.hasKey("delayMs")) intent.putExtra("delayMs", options.getInt("delayMs"))
        if (options.hasKey("clickOnMatch")) intent.putExtra("clickOnMatch", options.getBoolean("clickOnMatch"))
        startService(intent)
        emit(EVENT_DETECTION_STARTED, null)
        promise.resolve(null)
    }

    @ReactMethod
    fun stopDetection(promise: Promise) {
        startService(Intent(ACTION_STOP_DETECTION))
        emit(EVENT_DETECTION_STOPPED, null)
        promise.resolve(null)
    }

    @ReactMethod
    fun deleteTemplate(templateId: String, promise: Promise) {
        val remaining = Arguments.createArray()
        val current = readTemplates()
        for (index in 0 until current.size()) {
            val item = current.getMap(index) ?: continue
            if (item.getString("id") != templateId) remaining.pushMap(item)
        }
        preferences.edit().putString("templates", writableArrayToJson(remaining)).apply()
        promise.resolve(null)
    }

    fun saveTemplate(template: WritableMap) {
        val updated = Arguments.createArray().apply { pushMap(template) }
        for (index in 0 until readTemplates().size()) {
            val item = readTemplates().getMap(index) ?: continue
            if (item.getString("id") != template.getString("id")) updated.pushMap(item)
        }
        preferences.edit().putString("templates", writableArrayToJson(updated)).apply()
        emit(EVENT_TEMPLATE_SAVED, Arguments.createMap().apply { putMap("template", template) })
    }

    private fun emit(eventName: String, payload: WritableMap?) {
        reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(eventName, payload)
    }

    private fun startService(intent: Intent) {
        intent.setClass(reactContext, ScreenCaptureService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) reactContext.startForegroundService(intent)
        else reactContext.startService(intent)
    }

    private fun hasOverlayPermission() = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(reactContext)

    private fun openOverlaySettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            reactContext.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${reactContext.packageName}")).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) })
        }
    }

    private fun readTemplates(): com.facebook.react.bridge.WritableArray {
        val result = Arguments.createArray()
        val array = JSONArray(preferences.getString("templates", "[]") ?: "[]")
        for (index in 0 until array.length()) {
            val item = array.getJSONObject(index)
            result.pushMap(Arguments.createMap().apply {
                putString("id", item.optString("id")); putString("name", item.optString("name"))
                putString("uri", item.optString("uri")); putString("previewUri", item.optString("previewUri"))
                putInt("width", item.optInt("width")); putInt("height", item.optInt("height"))
            })
        }
        return result
    }

    private fun writableArrayToJson(array: ReadableArray): String {
        val result = JSONArray()
        for (index in 0 until array.size()) {
            val item = array.getMap(index) ?: continue
            result.put(JSONObject().apply {
                put("id", item.getString("id")); put("name", item.getString("name"))
                put("uri", item.getString("uri")); put("previewUri", item.getString("previewUri"))
                put("width", item.getInt("width")); put("height", item.getInt("height"))
            })
        }
        return result.toString()
    }
}
