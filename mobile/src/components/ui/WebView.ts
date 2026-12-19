import type { ComponentType, RefAttributes } from 'react';
import { WebView as RNCWebView, type WebViewProps } from 'react-native-webview';

// The WebView instance: injectJavaScript, postMessage, reload, ...
export type WebViewHandle = RNCWebView;

// react-native-webview's class typings intersect React Native's host `ref`
// (declared on ViewProps since RN 0.88) with their own instance ref, which
// leaves no assignable ref type. Same component, ref typed as the instance.
export const WebView = RNCWebView as unknown as ComponentType<
  Omit<WebViewProps, 'ref'> & RefAttributes<WebViewHandle>
>;
