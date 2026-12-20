package com.worldguessr.maptouch

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class MapTouchModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MapTouch")
    View(MapTouchView::class) {}
  }
}
