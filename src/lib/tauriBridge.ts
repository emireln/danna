// Tauri v2 adapter implementing the exact DannaBridge interface so every React screen,
// animation, and feature works identically under Rust/WebView2 with zero UI changes.
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AppInfo,
  AppSettings,
  CompletionRequest,
  CompletionResult,
  DannaBridge,
  KeysState,
  LiveEvent,
  LiveStartOptions,
  ReplyChunk,
  SpeechChunk,
  SpeechStart,
  SpeechVoices,
  StreamedReply,
  UpdateCheck,
  UpdateStatus,
  WindowState,
} from './bridge';
import type { AIModel, AISelection, Provider } from './types';
import { buildKokoroPhonemes } from './kokoroPhonemes';

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function encodeMetaHeader(meta: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(meta));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function subscribe<T>(eventName: string, callback: (payload: T) => void): () => void {
  let active = true;
  let unlisten: UnlistenFn | null = null;
  void listen<T>(eventName, (event) => {
    if (active) callback(event.payload);
  }).then((fn) => {
    if (active) unlisten = fn;
    else fn();
  });
  return () => {
    active = false;
    unlisten?.();
    unlisten = null;
  };
}

function toBytes(input: unknown): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array(0);
}

/** Detects whether the app is running inside the Tauri v2 desktop host. */
export function isTauriHost(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Restores `danna.mode` once on Tauri's new WebView origin from existing `%APPDATA%\danna` files. */
export async function bootstrapTauriMode(): Promise<'local' | 'supabase' | null> {
  if (!isTauriHost()) return null;
  try {
    return await invoke<'local' | 'supabase' | null>('app_bootstrap_mode');
  } catch {
    return null;
  }
}

export function createTauriBridge(): DannaBridge {
  return Object.freeze({
    info: () => invoke<AppInfo>('app_info'),

    keys: Object.freeze({
      state: () => invoke<KeysState>('keys_state'),
      add: (key: string) =>
        invoke<KeysState & { provider: Provider; label: string; models: AIModel[] }>('keys_add', { key }),
      remove: (provider: Provider) => invoke<KeysState>('keys_remove', { provider }),
      models: (provider: Provider) => invoke<AIModel[]>('ai_models', { provider }),
      select: (provider: Provider, model: string) => invoke<AISelection>('ai_select', { provider, model }),
      exportKey: (provider: Provider) => invoke<{ key: string }>('keys_export', { provider }),
      importKey: (provider: Provider, key: string) => invoke<KeysState>('keys_import', { provider, key }),
      markAccount: (provider: Provider) => invoke<KeysState>('keys_mark_account', { provider }),
      forgetAccount: () => invoke<KeysState>('keys_forget_account'),
      releaseAccount: () => invoke<KeysState>('keys_release_account'),
    }),

    ai: Object.freeze({
      complete: (request: CompletionRequest) => invoke<CompletionResult>('ai_complete', { request }),
      stream: (id: string, request: CompletionRequest) =>
        invoke<StreamedReply>('ai_stream', { request: { ...request, id } }),
      stop: (id: string) => invoke<{ stopped: boolean }>('ai_stop', { id }),
      onChunk: (callback: (chunk: ReplyChunk) => void) => subscribe<ReplyChunk>('ai:chunk', callback),
      transcribe: (audio: ArrayBuffer, mime: string) =>
        invoke<{ text: string }>('ai_transcribe', new Uint8Array(audio), {
          headers: { 'x-danna-mime': mime || 'audio/webm' },
        }),
    }),

    speech: Object.freeze({
      start: async (id: string, text: string, voice: string) => {
        const { phonemesUs, phonemesUk } = await buildKokoroPhonemes(text, voice);
        return invoke<SpeechStart>('speech_start', {
          payload: { id, text, voice, phonemesUs, phonemesUk },
        });
      },
      stop: (id: string) => invoke<{ stopped: boolean }>('speech_stop', { id }),
      voices: () => invoke<SpeechVoices>('speech_voices'),
      onChunk: (callback: (chunk: SpeechChunk) => void) =>
        subscribe<SpeechChunk & { audioB64?: string }>('speech:chunk', (raw) => {
          if (raw.audioB64) {
            const { audioB64, ...rest } = raw;
            callback({ ...rest, audio: decodeBase64(audioB64) });
          } else {
            callback(raw);
          }
        }),
    }),

    live: Object.freeze({
      start: (options: LiveStartOptions) =>
        invoke<{ started: true; model: string }>('live_start', { options }),
      stop: () => invoke<{ stopped: boolean }>('live_stop'),
      sendText: (text: string) => invoke<boolean>('live_text', { text }),
      sendAudio: (frame: ArrayBuffer) => {
        void invoke<boolean>('live_audio', new Uint8Array(frame)).catch(() => undefined);
      },
      sendActivity: (kind: 'start' | 'end') => {
        void invoke<boolean>('live_activity', { kind }).catch(() => undefined);
      },
      onEvent: (callback: (event: LiveEvent) => void) =>
        subscribe<LiveEvent & { dataB64?: string }>('live:event', (raw) => {
          if (raw.type === 'audio' && raw.dataB64) {
            callback({ type: 'audio', mimeType: raw.mimeType, data: decodeBase64(raw.dataB64) });
          } else {
            callback(raw);
          }
        }),
    }),

    local: Object.freeze({
      // Routes binary blob methods over Tauri's zero-JSON raw binary IPC; all other methods use JSON local_call.
      call: async <T = unknown>(method: string, args: unknown[] = []): Promise<T> => {
        if (method === 'getAvatar') {
          const buf = await invoke<ArrayBuffer>('local_get_avatar');
          return (buf.byteLength > 0 ? new Uint8Array(buf) : null) as T;
        }
        if (method === 'setAvatar') {
          return invoke<T>('local_set_avatar', toBytes(args[0]));
        }
        if (method === 'getBanner') {
          const buf = await invoke<ArrayBuffer>('local_get_banner');
          return (buf.byteLength > 0 ? new Uint8Array(buf) : null) as T;
        }
        if (method === 'setBanner') {
          return invoke<T>('local_set_banner', toBytes(args[0]));
        }
        if (method === 'getLibraryFileData') {
          const buf = await invoke<ArrayBuffer>('local_get_library_file', { id: String(args[0] ?? '') });
          return (buf.byteLength > 0 ? new Uint8Array(buf) : null) as T;
        }
        if (method === 'insertLibraryFile') {
          const input = (args[0] ?? {}) as Record<string, unknown>;
          const { data, ...meta } = input;
          return invoke<T>('local_insert_library_file', toBytes(data), {
            headers: { 'x-danna-meta': encodeMetaHeader(meta) },
          });
        }
        if (method === 'updateLibraryFile') {
          const id = String(args[0] ?? '');
          const input = (args[1] ?? {}) as Record<string, unknown>;
          return invoke<T>('local_update_library_file', toBytes(input.data), {
            headers: { 'x-danna-meta': encodeMetaHeader({ id, extracted_text: input.extracted_text ?? '' }) },
          });
        }
        return invoke<T>('local_call', { method, args });
      },
    }),

    settings: Object.freeze({
      get: () => invoke<AppSettings>('settings_get'),
      set: (patch: Partial<AppSettings>) => invoke<AppSettings>('settings_set', { patch }),
    }),

    session: Object.freeze({
      get: (key: string) => invoke<string | null>('session_get', { key }),
      set: (key: string, value: string) => invoke<boolean>('session_set', { key, value }),
      remove: (key: string) => invoke<void>('session_remove', { key }),
    }),

    window: Object.freeze({
      minimize: () => invoke<void>('window_minimize'),
      toggleMaximize: () => invoke<void>('window_toggle_maximize'),
      close: () => invoke<void>('window_close'),
      show: () => invoke<void>('window_show'),
      state: () => invoke<WindowState>('window_state'),
      onState: (callback: (state: WindowState) => void) => subscribe<WindowState>('window:state', callback),
    }),

    update: Object.freeze({
      status: () => invoke<UpdateStatus>('update_status'),
      check: () => invoke<UpdateCheck>('update_check'),
      download: () => invoke<void>('update_download'),
      install: () => invoke<void>('update_install'),
      onStatus: (callback: (status: UpdateStatus) => void) => subscribe<UpdateStatus>('update:status', callback),
    }),

    onNavigate: (callback: (path: string) => void) => subscribe<string>('app:navigate', callback),
    openExternal: (url: string) => invoke<void>('shell_open', { url }),

    auth: Object.freeze({
      openSignIn: (url: string) => invoke<void>('auth_open_sign_in', { url }),
      onCallback: (callback: (address: string) => void) => subscribe<string>('auth:callback', callback),
      onRejected: (callback: () => void) => subscribe<unknown>('auth:rejected', () => callback()),
    }),
  });
}
