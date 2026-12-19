import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform, Share } from 'react-native';
import { t } from '../shared/locale';

const PNG = 'data:image/png;base64,';
type QuizShare = { share(image: string, message: string, title: string): Promise<void> };

export async function shareQuizResult(message: string, image: unknown, title?: unknown) {
  // Only accept the embedded card, never a file path supplied by a WebView.
  if (typeof image === 'string' && image.length < 5_000_000 && image.startsWith(PNG + 'iVBORw0KGgo')) {
    try {
      const native = requireOptionalNativeModule<QuizShare>('QuizShare');
      const data = image.slice(PNG.length);
      if (Platform.OS === 'ios' && native) {
        await native.share(data, message, t('quizBeatScore'));
        return;
      }
      if (native || Platform.OS === 'ios') {
        // Android resolves when the chooser opens. The receiving app still needs the file.
        const dir = new Directory(Paths.cache, 'quiz-shares');
        dir.create({ idempotent: true });
        const now = Date.now();
        // Keep previous shares readable on Android and older iOS builds.
        for (const item of dir.list()) {
          const at = item instanceof Directory ? Number(item.name) : 'modificationTime' in item ? item.modificationTime : 0;
          if (!at || now - at > 86400000) item.delete();
        }
        const folder = new Directory(dir, String(now));
        folder.create({ idempotent: true });
        const file = new File(folder, 'WorldGuessr.png');
        await file.write(data, { encoding: 'base64' });
        if (native) await native.share(file.contentUri, message, typeof title === 'string' ? title : message.split('\n')[0]);
        else await Share.share({ message, url: file.uri });
        return;
      }
    } catch {
      // Disk full or image sharing unavailable. Keep the challenge link usable.
    }
  }
  await Share.share({ message });
}
