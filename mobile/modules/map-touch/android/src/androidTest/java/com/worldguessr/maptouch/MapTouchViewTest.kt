package com.worldguessr.maptouch

import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Test

class MapTouchViewTest {
  @Test
  fun interruptedPinchDoesNotLeaveAFingerOnTheNextTap() {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    instrumentation.runOnMainSync {
      val context = instrumentation.targetContext
      val map = MapTouchView(context)
      val received = mutableListOf<Pair<Int, List<Int>>>()
      map.addView(object : View(context) {
        override fun onTouchEvent(event: MotionEvent): Boolean {
          received.add(event.actionMasked to (0 until event.pointerCount).map(event::getPointerId))
          return true
        }
      })
      val size = View.MeasureSpec.makeMeasureSpec(100, View.MeasureSpec.EXACTLY)
      map.measure(size, size)
      map.layout(0, 0, 100, 100)

      val start = SystemClock.uptimeMillis()
      fun send(action: Int, vararg ids: Int) {
        val event = MotionEvent.obtain(
          start, SystemClock.uptimeMillis(), action, ids.size,
          Array(ids.size) { MotionEvent.PointerProperties().apply { id = ids[it]; toolType = MotionEvent.TOOL_TYPE_FINGER } },
          Array(ids.size) { MotionEvent.PointerCoords().apply { x = 20f + it * 50f; y = 50f } },
          0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0
        )
        map.dispatchTouchEvent(event)
        event.recycle()
      }

      for (cancel in listOf(true, false)) {
        received.clear()
        send(MotionEvent.ACTION_DOWN, 0)
        send(MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT), 0, 1)
        send(MotionEvent.ACTION_POINTER_UP, 0, 1)
        if (cancel) send(MotionEvent.ACTION_CANCEL, 0)
        send(MotionEvent.ACTION_DOWN, 0)
        send(MotionEvent.ACTION_UP, 0)

        assertEquals(listOf(
          MotionEvent.ACTION_DOWN to listOf(0),
          MotionEvent.ACTION_POINTER_DOWN to listOf(0, 1),
          MotionEvent.ACTION_POINTER_UP to listOf(0, 1),
          MotionEvent.ACTION_CANCEL to listOf(1),
          MotionEvent.ACTION_DOWN to listOf(0),
          MotionEvent.ACTION_UP to listOf(0)
        ), received)
      }
    }
  }
}
