import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform, Share } from 'react-native';

const PNG = 'data:image/png;base64,';
type AndroidShare = { share(uri: string, message: string): Promise<void> };

export async function shareQuizResult(message: string, image: unknown) {
  // Only accept the embedded card, never a file path supplied by a WebView.
  if (typeof image === 'string' && image.length < 5_000_000 && image.startsWith(PNG + 'iVBORw0KGgo')) {
    try {
      const android = Platform.OS === 'android' ? requireOptionalNativeModule<AndroidShare>('QuizShare') : null;
      if (android || Platform.OS === 'ios') {
        // Android resolves when the chooser opens. The receiving app still needs the file.
        const dir = new Directory(Paths.cache, 'quiz-shares');
        dir.create({ idempotent: true });
        const now = Date.now();
        // Each share gets a folder named by its time, so the share sheet shows
        // the plain name "WorldGuessr.png" and an earlier share stays readable.
        for (const item of dir.list()) {
          const at = item instanceof Directory ? Number(item.name) : 'modificationTime' in item ? item.modificationTime : 0;
          if (!at || now - at > 86400000) item.delete();
        }
        const folder = new Directory(dir, String(now));
        folder.create({ idempotent: true });
        const file = new File(folder, 'WorldGuessr.png');
        await file.write(image.slice(PNG.length), { encoding: 'base64' });
        if (android) await android.share(file.contentUri, message);
        else await Share.share({ message, url: file.uri });
        return;
      }
    } catch {
      // Disk full or image sharing unavailable. Keep the challenge link usable.
    }
  }
  await Share.share({ message });
}
