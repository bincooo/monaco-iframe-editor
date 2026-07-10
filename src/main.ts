import type * as MonacoEditor from 'monaco-editor';
import './style.css';

type MonacoApi = typeof MonacoEditor;
type StandaloneEditor = MonacoEditor.editor.IStandaloneCodeEditor;
type TextModel = MonacoEditor.editor.ITextModel;
type Theme = 'vs-dark' | 'vs' | 'hc-black' | 'hc-light';

declare global {
  interface Window {
    monaco?: MonacoApi;
    MonacoEnvironment?: MonacoEditor.Environment;
    require?: {
      config: (options: { paths: Record<string, string> }) => void;
      (
        dependencies: string[],
        callback: () => void,
        errorback?: (error: unknown) => void,
      ): void;
    };
  }
}

type RenderFilePayload = {
  name?: string;
  path?: string;
  content: string;
  language?: string;
  readOnly?: boolean;
};

type IncomingMessage =
  | {
    type: 'MONACO_RENDER_FILE';
    payload: RenderFilePayload;
  }
  | {
    type: 'MONACO_SET_THEME';
    payload: {
      theme: Theme;
    };
  }
  | {
    type: 'MONACO_SET_READONLY';
    payload: {
      readOnly: boolean;
    };
  }
  | {
    type: 'MONACO_FORMAT';
  }
  // 兼容更短的调用方式：{ type: 'render-file', fileName, code }
  | {
    type: 'render-file';
    fileName?: string;
    code?: string;
    content?: string;
    language?: string;
    readOnly?: boolean;
  };

type OutgoingMessage =
  | {
    type: 'MONACO_EDITOR_READY';
    payload: {
      supportedIncomingTypes: string[];
    };
  }
  | {
    type: 'MONACO_FILE_RENDERED';
    payload: {
      fileName: string;
      language: string;
      length: number;
    };
  }
  | {
    type: 'MONACO_CONTENT_CHANGED';
    payload: {
      fileName: string;
      language: string;
      content: string;
    };
  }
  | {
    type: 'MONACO_ERROR';
    payload: {
      message: string;
    };
  };

const editorEl = mustGetElement<HTMLDivElement>('#editor');

let monacoApi: MonacoApi | null = null;
let editor: StandaloneEditor | null = null;
let currentFileName = 'untitled.txt';
let currentLanguage = 'plaintext';
let currentTheme: Theme = 'vs-dark';
let currentModel: TextModel | null = null;
let changeTimer: number | undefined;
let editorReady = false;
const pendingMessages: IncomingMessage[] = [];

window.addEventListener('message', (event: MessageEvent) => {
  if (!isAllowedOrigin(event.origin)) {
    postError(`已拒绝来自 ${event.origin || 'null'} 的消息。`);
    return;
  }

  const message = parseIncomingMessage(event.data);
  if (!message) return;

  if (!editorReady) {
    pendingMessages.push(message);
    return;
  }

  try {
    handleIncomingMessage(message);
  } catch (error) {
    postError(error instanceof Error ? error.message : String(error));
  }
});

void bootstrap();

async function bootstrap() {

  try {
    monacoApi = await loadMonaco();
    editor = monacoApi.editor.create(editorEl, {
      automaticLayout: true,
      fontSize: 14,
      minimap: { enabled: true },
      scrollBeyondLastLine: false,
      theme: currentTheme,
      readOnly: false,
      wordWrap: 'on',
      tabSize: 2,
      insertSpaces: true,
    });

    setEditorModel({
      name: currentFileName,
      content: '// 父页面可以通过 iframe.contentWindow.postMessage(...) 发送文件内容到这里。\n',
      language: currentLanguage,
    });

    editor.onDidChangeModelContent(() => {
      window.clearTimeout(changeTimer);
      changeTimer = window.setTimeout(() => {
        const instance = requireEditor();
        postToParent({
          type: 'MONACO_CONTENT_CHANGED',
          payload: {
            fileName: currentFileName,
            language: currentLanguage,
            content: instance.getValue(),
          },
        });
      }, 250);
    });

    editorReady = true;
    postToParent({
      type: 'MONACO_EDITOR_READY',
      payload: {
        supportedIncomingTypes: [
          'MONACO_RENDER_FILE',
          'MONACO_SET_THEME',
          'MONACO_SET_READONLY',
          'MONACO_FORMAT',
          'render-file',
        ],
      },
    });

    for (const message of pendingMessages.splice(0)) {
      handleIncomingMessage(message);
    }
  } catch (error) {
    postError(error instanceof Error ? error.message : String(error));
  }
}

function handleIncomingMessage(message: IncomingMessage) {
  switch (message.type) {
    case 'MONACO_RENDER_FILE': {
      setEditorModel(message.payload);
      break;
    }
    case 'render-file': {
      setEditorModel({
        name: message.fileName,
        content: message.content ?? message.code ?? '',
        language: message.language,
        readOnly: message.readOnly,
      });
      break;
    }
    case 'MONACO_SET_THEME': {
      currentTheme = message.payload.theme;
      requireMonaco().editor.setTheme(currentTheme);
      break;
    }
    case 'MONACO_SET_READONLY': {
      requireEditor().updateOptions({ readOnly: message.payload.readOnly });
      break;
    }
    case 'MONACO_FORMAT': {
      void formatDocument();
      break;
    }
    default: {
      assertNever(message);
    }
  }
}

function setEditorModel(file: RenderFilePayload) {
  if (typeof file.content !== 'string') {
    throw new Error('MONACO_RENDER_FILE.payload.content 必须是字符串。');
  }

  const api = requireMonaco();
  const instance = requireEditor();
  const nextFileName = file.path || file.name || 'untitled.txt';
  const nextLanguage = normalizeLanguage(file.language || inferLanguage(nextFileName));
  const uri = api.Uri.parse(`file:///${encodeURIComponent(nextFileName).replace(/%2F/g, '/')}`);

  currentModel?.dispose();
  currentModel = api.editor.createModel(file.content, nextLanguage, uri);
  instance.setModel(currentModel);
  instance.updateOptions({ readOnly: Boolean(file.readOnly) });

  currentFileName = nextFileName;
  currentLanguage = nextLanguage;

  postToParent({
    type: 'MONACO_FILE_RENDERED',
    payload: {
      fileName: currentFileName,
      language: currentLanguage,
      length: file.content.length,
    },
  });
}

async function formatDocument() {
  const instance = requireEditor();
  const action = instance.getAction('editor.action.formatDocument');
  if (!action) {
    return;
  }

  try {
    await action.run();
  } catch {
  }
}

function loadMonaco(): Promise<MonacoApi> {
  if (window.monaco) return Promise.resolve(window.monaco);

  const baseUrl = getBaseUrl();
  const monacoRoot = new URL(`${baseUrl}monaco/`, window.location.href).toString();
  const vsRoot = `${baseUrl}monaco/vs`;
  const loaderUrl = `${baseUrl}monaco/vs/loader.js`;

  return loadScript(loaderUrl).then(
    () =>
      new Promise<MonacoApi>((resolve, reject) => {
        if (!window.require) {
          reject(new Error('monaco-editor AMD loader 加载失败：window.require 不存在。'));
          return;
        }

        window.MonacoEnvironment = {
          getWorkerUrl() {
            const workerMainUrl = new URL('vs/base/worker/workerMain.js', monacoRoot).toString();
            const workerSource = `self.MonacoEnvironment = { baseUrl: ${JSON.stringify(monacoRoot)} }; importScripts(${JSON.stringify(workerMainUrl)});`;
            return `data:text/javascript;charset=utf-8,${encodeURIComponent(workerSource)}`;
          },
        };

        window.require.config({ paths: { vs: vsRoot } });
        window.require(
          ['vs/editor/editor.main'],
          () => {
            if (!window.monaco) {
              reject(new Error('monaco-editor 初始化失败：window.monaco 不存在。'));
              return;
            }
            resolve(window.monaco);
          },
          reject,
        );
      }),
  );
}

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`脚本加载失败：${src}`));
    document.head.appendChild(script);
  });
}

function getBaseUrl() {
  const base = import.meta.env.BASE_URL || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

function parseIncomingMessage(data: unknown): IncomingMessage | null {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as IncomingMessage;
    } catch {
      return null;
    }
  }

  if (data && typeof data === 'object' && 'type' in data) {
    return data as IncomingMessage;
  }

  return null;
}

function isAllowedOrigin(origin: string) {
  const allowed = import.meta.env.VITE_ALLOWED_PARENT_ORIGINS || '*';
  if (allowed === '*') return true;

  const whitelist = allowed
    .split(',')
    .map((item: string) => item.trim())
    .filter(Boolean);

  // 同源消息直接允许；本地 file/sandbox iframe 可能是 "null"，如需允许请在环境变量中显式配置 null。
  return origin === window.location.origin || whitelist.includes(origin);
}

function postToParent(message: OutgoingMessage) {
  window.parent?.postMessage(message, '*');
}

function postError(message: string) {
  postToParent({
    type: 'MONACO_ERROR',
    payload: { message },
  });
}

function mustGetElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`页面基础 DOM 缺失：${selector}`);
  }
  return element;
}

function requireMonaco() {
  if (!monacoApi) {
    throw new Error('monaco-editor 尚未初始化完成。');
  }
  return monacoApi;
}

function requireEditor() {
  if (!editor) {
    throw new Error('编辑器实例尚未初始化完成。');
  }
  return editor;
}

function inferLanguage(fileName: string) {
  const lower = fileName.toLowerCase();
  const ext = lower.split('.').pop() || '';

  const extensionMap: Record<string, string> = {
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    json: 'json',
    css: 'css',
    scss: 'scss',
    less: 'less',
    html: 'html',
    htm: 'htm',
    vue: 'vue',
    md: 'markdown',
    markdown: 'markdown',
    py: 'python',
    java: 'java',
    c: 'c',
    h: 'c',
    cpp: 'cpp',
    cc: 'cpp',
    cxx: 'cpp',
    cs: 'csharp',
    go: 'go',
    rs: 'rust',
    php: 'php',
    rb: 'ruby',
    sh: 'shell',
    bash: 'shell',
    yml: 'yaml',
    yaml: 'yaml',
    xml: 'xml',
    sql: 'sql',
    txt: 'plaintext',
  };

  return extensionMap[ext] || 'plaintext';
}

function normalizeLanguage(language: string) {
  const normalized = language.toLowerCase();
  const aliases: Record<string, string> = {
    js: 'javascript',
    jsx: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    text: 'plaintext',
    shellscript: 'shell',
    bash: 'shell',
    // Monaco 默认没有 vue/react 这两个 language id：
    // Vue 单文件组件按 HTML 高亮，React/TSX 按 TypeScript 高亮。
    vue: 'html',
    react: 'typescript',
    tsreact: 'typescript',
    'react-tsx': 'typescript',
    jsxreact: 'javascript',
    'react-jsx': 'javascript',
  };

  return aliases[normalized] || normalized;
}

function assertNever(value: never): never {
  throw new Error(`未知消息类型：${JSON.stringify(value)}`);
}
