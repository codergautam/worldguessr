package com.worldguessr.maptouch

import android.content.Context
import android.os.SystemClock
import android.view.MotionEvent
import android.widget.FrameLayout
import expo.modules.core.interfaces.DoNotStrip

// A parent can cancel with just pointer 0, even if the map still has pointer 1.
// WebView keeps the omitted finger in TouchEvent.touches across gestures, so
// Leaflet treats every subsequent tap and drag as a pinch.
class MapTouchView @DoNotStrip constructor(context: Context) : FrameLayout(context) {
  private var contacts: MotionEvent? = null

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_POINTER_UP -> {
        // A fresh DOWN also ends a gesture whose release never reached us.
        if (event.actionMasked == MotionEvent.ACTION_DOWN) finishGesture()
        contacts?.recycle()
        contacts = MotionEvent.obtainNoHistory(event)
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> return finishGesture(event)
    }
    return super.dispatchTouchEvent(event)
  }

  private fun finishGesture(end: MotionEvent? = null): Boolean {
    val last = contacts ?: return false
    contacts = null
    // POINTER_UP still includes the lifted finger. Cancelling it twice can
    // swallow the release of the next tap that reuses its ID.
    val indices = (0 until last.pointerCount).filterNot {
      last.actionMasked == MotionEvent.ACTION_POINTER_UP && it == last.actionIndex
    }
    if (end != null && end.pointerCount == indices.size &&
      indices.all { end.findPointerIndex(last.getPointerId(it)) >= 0 }) {
      last.recycle()
      return super.dispatchTouchEvent(end)
    }

    val cancel = MotionEvent.obtain(
      last.downTime, end?.eventTime ?: SystemClock.uptimeMillis(), MotionEvent.ACTION_CANCEL, indices.size,
      Array(indices.size) { i -> MotionEvent.PointerProperties().also { last.getPointerProperties(indices[i], it) } },
      Array(indices.size) { i -> MotionEvent.PointerCoords().also { last.getPointerCoords(indices[i], it) } },
      last.metaState, last.buttonState, last.xPrecision, last.yPrecision,
      last.deviceId, last.edgeFlags, last.source, last.flags
    )
    last.recycle()
    val handled = super.dispatchTouchEvent(cancel)
    cancel.recycle()
    return handled
  }

  override fun onDetachedFromWindow() {
    finishGesture()
    super.onDetachedFromWindow()
  }
}
