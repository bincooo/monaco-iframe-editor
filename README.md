# Monaco iframe Editor

一个基于 Vite + TypeScript + `monaco-editor` 的示例项目：编辑器运行在 iframe 页面中，通过 `window.postMessage` 接收父页面传来的文件内容并渲染代码。

本项目使用 npm 包 `monaco-editor` 的 AMD/min 版本作为静态资源加载，避免把完整 Monaco 打进业务 bundle；`vite.config.ts` 会在开发服务中代理 `/monaco/vs/*`，构建时复制 Monaco 静态资源到 `dist/monaco/vs`。

## 安装与运行

```bash
npm install
npm run dev
```

- 编辑器页面：<http://localhost:5173/>
- 父页面发送消息示例：<http://localhost:5173/parent-demo.html>

构建：

```bash
npm run build
npm run preview
```

## 已内置示例类型

父页面示例 `public/parent-demo.html` 已内置这些代码类型模板：

- TypeScript
- JavaScript
- Java
- Vue 单文件组件，发送 `language: 'vue'`，iframe 内部会按 HTML 高亮
- React TSX，发送 `language: 'react'`，iframe 内部会按 TypeScript 高亮
- SQL
- JSON
- HTML
- CSS
- Markdown

## iframe 消息协议

父页面向 iframe 发送文件：

```ts
const iframe = document.querySelector<HTMLIFrameElement>('#editorFrame')!;

iframe.contentWindow?.postMessage(
  {
    type: 'MONACO_RENDER_FILE',
    payload: {
      name: 'src/main.ts',
      content: 'console.log("hello monaco")',
      // 可选：不传会根据文件扩展名推断
      language: 'typescript',
      // 可选：是否只读
      readOnly: false,
    },
  },
  window.location.origin,
);
```

也兼容简写：

```ts
iframe.contentWindow?.postMessage(
  {
    type: 'render-file',
    fileName: 'demo.js',
    code: 'console.log("demo")',
  },
  window.location.origin,
);
```

iframe 会向父页面发送这些事件：

```ts
window.addEventListener('message', (event) => {
  switch (event.data?.type) {
    case 'MONACO_EDITOR_READY':
      console.log('编辑器准备完成');
      break;
    case 'MONACO_FILE_RENDERED':
      console.log('文件已渲染', event.data.payload);
      break;
    case 'MONACO_CONTENT_CHANGED':
      console.log('内容变化', event.data.payload.content);
      break;
    case 'MONACO_ERROR':
      console.error(event.data.payload.message);
      break;
  }
});
```

还支持父页面发送这些控制消息：

```ts
// 设置主题
iframe.contentWindow?.postMessage({
  type: 'MONACO_SET_THEME',
  payload: { theme: 'vs-dark' }, // 'vs' | 'vs-dark' | 'hc-black' | 'hc-light'
}, window.location.origin);

// 设置只读
iframe.contentWindow?.postMessage({
  type: 'MONACO_SET_READONLY',
  payload: { readOnly: true },
}, window.location.origin);

// 请求格式化
iframe.contentWindow?.postMessage({ type: 'MONACO_FORMAT' }, window.location.origin);
```

## 安全说明

默认开发环境允许任意 origin 向 iframe 发送消息，方便本地调试。生产环境建议通过环境变量配置允许的父页面来源：

```bash
VITE_ALLOWED_PARENT_ORIGINS=https://your-parent-domain.com npm run build
```

多个来源用英文逗号分隔：

```bash
VITE_ALLOWED_PARENT_ORIGINS=https://a.example.com,https://b.example.com npm run build
```

如果你的 iframe 使用 sandbox 或 file 场景，`event.origin` 可能是 `null`，只有在确认安全时才把 `null` 加入白名单。

## 关键文件

- `src/main.ts`：Monaco 静态加载、编辑器初始化、iframe 消息监听与渲染逻辑。
- `vite.config.ts`：开发时代理 Monaco 静态文件，构建时复制 Monaco 静态资源。
- `public/parent-demo.html`：父页面如何通过 iframe 发送文件内容的完整示例。
- `src/style.css`：编辑器页面样式。
