package expo.modules.moniocr

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.min

/** On-device OCR with the bundled ML Kit Latin model. Nothing leaves the device. */
class MoniOcrModule : Module() {
  private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
  private val pdfExecutor = Executors.newSingleThreadExecutor()

  private fun linesOf(text: Text, offsetY: Int): List<Map<String, Any>> =
    text.textBlocks.flatMap { block ->
      block.lines.map { line ->
        val box = line.boundingBox
        mapOf(
          "text" to line.text,
          "box" to listOf(
            box?.left ?: 0, (box?.top ?: 0) + offsetY, box?.width() ?: 0, box?.height() ?: 0
          ),
          "confidence" to line.confidence.toDouble()
        )
      }
    }

  override fun definition() = ModuleDefinition {
    Name("MoniOcr")

    AsyncFunction("recognize") { uri: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("E_NO_CONTEXT", "React context unavailable", null)
        return@AsyncFunction
      }
      val image = try {
        // Applies the EXIF rotation; width/height below are the rotated dimensions.
        InputImage.fromFilePath(context, Uri.parse(uri))
      } catch (e: Exception) {
        promise.reject("E_IMAGE", "Cannot read image: ${e.message}", e)
        return@AsyncFunction
      }
      val started = System.nanoTime()
      recognizer.process(image)
        .addOnSuccessListener { text ->
          promise.resolve(
            mapOf(
              "lines" to linesOf(text, 0),
              "width" to image.width,
              "height" to image.height,
              "engineMs" to (System.nanoTime() - started) / 1_000_000.0
            )
          )
        }
        .addOnFailureListener { e -> promise.reject("E_OCR", e.message ?: "OCR failed", e) }
    }

    // Renders the first `maxPages` pages (2x, white background) and reads them one after the other.
    // Lines of page n are shifted below page n-1, as if the pages were one long receipt.
    AsyncFunction("recognizePdf") { uri: String, maxPages: Int, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("E_NO_CONTEXT", "React context unavailable", null)
        return@AsyncFunction
      }
      pdfExecutor.execute {
        val started = System.nanoTime()
        try {
          val parsed = Uri.parse(uri)
          val fd = if (parsed.scheme == "content") {
            context.contentResolver.openFileDescriptor(parsed, "r")
          } else {
            ParcelFileDescriptor.open(File(parsed.path ?: uri), ParcelFileDescriptor.MODE_READ_ONLY)
          } ?: throw IllegalStateException("Cannot open $uri")
          val lines = mutableListOf<Map<String, Any>>()
          var width = 0
          var height = 0
          fd.use {
            PdfRenderer(it).use { renderer ->
              for (i in 0 until min(renderer.pageCount, maxPages)) {
                renderer.openPage(i).use { page ->
                  val scale = 2
                  val bitmap = Bitmap.createBitmap(page.width * scale, page.height * scale, Bitmap.Config.ARGB_8888)
                  bitmap.eraseColor(Color.WHITE)
                  page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                  val text = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)))
                  lines += linesOf(text, height)
                  width = maxOf(width, bitmap.width)
                  height += bitmap.height
                  bitmap.recycle()
                }
              }
            }
          }
          promise.resolve(
            mapOf(
              "lines" to lines,
              "width" to width,
              "height" to height,
              "engineMs" to (System.nanoTime() - started) / 1_000_000.0
            )
          )
        } catch (e: Exception) {
          promise.reject("E_PDF", "Cannot read PDF: ${e.message}", e)
        }
      }
    }
  }
}
