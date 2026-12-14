package com.onlyfaucet.solver

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject

class ScreenAccessibilityService : AccessibilityService() {
    companion object {
        @Volatile private var instance: ScreenAccessibilityService? = null
        private const val TAP_MS = 60L

        fun isAvailable(): Boolean = instance != null

        fun tap(x: Int, y: Int, duration: Long = TAP_MS): Boolean {
            val service = instance ?: return false
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
            val path = Path().apply { moveTo(x.toFloat(), y.toFloat()) }
            val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, duration.coerceAtLeast(1))).build()
            return service.dispatchGesture(gesture, null, null)
        }

        fun startMacro(json: String, repeat: Int = 1): Boolean = instance?.startMacroInternal(json, repeat) ?: false
        fun stopMacro() { instance?.stopMacroInternal() }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var macroRunning = false
    private var macroActions = JSONArray()
    private var macroIndex = 0
    private var macroRepeat = 1
    private var currentRepeat = 0

    override fun onServiceConnected() { super.onServiceConnected(); instance = this }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = stopMacroInternal()

    private fun startMacroInternal(json: String, repeat: Int): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
        return try {
            val macro = JSONObject(json)
            macroActions = macro.optJSONArray("actions") ?: JSONArray()
            macroIndex = 0
            currentRepeat = 0
            macroRepeat = repeat.coerceAtLeast(1)
            macroRunning = true
            handler.post { executeNext() }
            true
        } catch (_: Exception) { false }
    }

    private fun stopMacroInternal() {
        macroRunning = false
        handler.removeCallbacksAndMessages(null)
    }

    private fun executeNext() {
        if (!macroRunning) return
        if (macroIndex >= macroActions.length()) {
            currentRepeat += 1
            if (currentRepeat >= macroRepeat) { stopMacroInternal(); return }
            macroIndex = 0
        }
        val action = macroActions.optJSONObject(macroIndex++) ?: run { executeNext(); return }
        val type = action.optString("type")
        val x = action.optInt("x", 0)
        val y = action.optInt("y", 0)
        val duration = action.optLong("duration", 300).coerceAtLeast(1)
        when (type) {
            "pause" -> handler.postDelayed({ executeNext() }, duration)
            "tap", "longPress" -> {
                val hold = if (type == "longPress") duration else TAP_MS
                tap(x, y, hold)
                handler.postDelayed({ executeNext() }, hold)
            }
            "swipe" -> {
                val x2 = action.optInt("x2", x + 300)
                val y2 = action.optInt("y2", y)
                swipe(x, y, x2, y2, duration)
                handler.postDelayed({ executeNext() }, duration)
            }
            "text" -> {
                inputText(action.optString("text", ""))
                handler.postDelayed({ executeNext() }, duration)
            }
            else -> executeNext()
        }
    }

    private fun swipe(x: Int, y: Int, x2: Int, y2: Int, duration: Long): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
        val path = Path().apply { moveTo(x.toFloat(), y.toFloat()); lineTo(x2.toFloat(), y2.toFloat()) }
        val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, duration.coerceAtLeast(1))).build()
        return dispatchGesture(gesture, null, null)
    }

    private fun inputText(value: String): Boolean {
        val node = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value) }
            return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        }
        return false
    }

    override fun onDestroy() { stopMacroInternal(); instance = null; super.onDestroy() }
}
