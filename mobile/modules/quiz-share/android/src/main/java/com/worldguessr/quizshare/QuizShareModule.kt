package com.worldguessr.quizshare

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// React Native's Android Share only sends text. Expo FileSystem owns the URI.
class QuizShareModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("QuizShare")

    AsyncFunction("share") { contentUri: String, message: String, title: String ->
      val activity = checkNotNull(appContext.currentActivity)
      val image = Uri.parse(contentUri)
      require(image.scheme == "content" && image.authority == activity.packageName + ".FileSystemFileProvider")
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "image/png"
        putExtra(Intent.EXTRA_TITLE, title)
        putExtra(Intent.EXTRA_STREAM, image)
        putExtra(Intent.EXTRA_TEXT, message)
        clipData = ClipData.newRawUri(title, image)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.startActivity(Intent.createChooser(send, null))
    }.runOnQueue(Queues.MAIN)
  }
}
