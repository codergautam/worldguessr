import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { Platform, View, type ViewProps } from 'react-native';

// Older development clients don't have the Android touch guard yet.
const MapTouchView = Platform.OS === 'android' && requireOptionalNativeModule('MapTouch')
  ? requireNativeView<ViewProps>('MapTouch')
  : View;

export default MapTouchView;
