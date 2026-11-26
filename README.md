# read-along-tracker

将当前转写与英语参考句对齐，返回与参考句一一对应的逐词状态。

## 安装

```bash
npm install read-along-tracker
```

安装时如果在终端里，会问模型存到哪。填相对当前项目的路径，例如 `public/runtime`，不要写本机绝对路径。约 180 MB，核对 SHA-256。该目录里已经有就跳过。`public/runtime` 在页面里这样用：

```js
listen({ url: '/runtime/' })
```

没有终端时不提问。模型的相对路径写在 `READ_ALONG_MODEL_RELATIVE_PATH=public/runtime`，或之后运行 `npx read-along-fetch public/runtime`。

```js
import { trackSentence } from 'read-along-tracker'

const session = trackSentence('Please close the door.')
const live = session.update('Please close the door.')
const done = session.finish()
```

`update(transcript)` 用整段转写重新对齐。分段识别时，传入累计后的全文。只保留英文字母、数字和撇号。参考句超过 200 个词，或转写超过 2000 个词、2 万个字符时，抛出 `RangeError`。

浏览器里可以直接听，模型用安装时保存的那一份。`url` 是页面能访问到的地址。需要 HTTPS。`onProgress` 报告模型载入进度。

```js
const session = trackSentence('Please close the door.')
const stop = await session.listen({
  url: '/runtime/',
  onProgress(loaded, total) {},
  onUpdate(view) {},
})
```

`onUpdate` 在转写变化时调用，值和 `update` 的返回值相同。这一句结束，或调用 `stop()`，结果就定格。

## 返回值

实测：`This is a small house.`，转写 `THIS IS A VERY SMALL HOUSE`，`finish` 后：

```js
{
  words: [
    { text: 'This', status: 'matched' },
    { text: 'is', status: 'matched' },
    { text: 'a', status: 'matched' },
    { text: 'small', status: 'matched' },
    { text: 'house.', status: 'matched' }
  ],
  extras: [{ text: 'very', at: 3 }]
}
```

同一批录音里，`Please close the door.` 听成 `PLEASE BANANA` 时没有多读：`close` 为 `{ status: 'preview', heard: 'banana', unclear: true }`，`the` 和 `door.` 仍是 `pending`，`extras` 为 `[]`。

`words` 与参考句等长。`status` 为 `pending`、`preview`、`matched`、`missed`、`wrong`。`heard` 只在替换时出现。

`extras` 为多读的词。`at` 是间隙：小于 `words.length` 时位于该词之前，等于 `words.length` 时位于整句之后。上面的 `very` 在 `small` 之前。句尾多读时 `at` 等于 `words.length`，例如 `Please close the door blah` 稳定后为 `[{ text: 'blah', at: 4, unclear: true }]`。

`unclear` 只出现在没对上的那个词或多读上。

`preview` 表示该词尚未稳定。`missed` 与 `wrong` 在后续词匹配成功，或调用 `finish` 后确定。重复、停顿和重读不记为 `wrong`。

`finish` 固定当前结果。此后 `update` 不再改变它。

## 开发

```bash
npm test
npm run fetch-runtime -- runtime
npm start
```

打开 <http://127.0.0.1:4173>。上面的命令把 sherpa-onnx v1.12.22 英文流式模型下载到 `runtime/`，约 180 MB，并核对发布页的 SHA-256。本仓库的页面用 `listen({ url: '/runtime/' })`。加载时另需约 512 MB 内存。

## 许可

本仓库的代码和文档为 [MIT](LICENSE)。

演示下载的 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) v1.12.22 为 Apache-2.0。这个英文包里的模型是 [streaming zipformer en 2023-06-21](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-2023-06-21)，模型卡为 Apache-2.0。权重不放进本仓库。包内的 ONNX Runtime 为 MIT。

`scripts/fetch-model-68.mjs` 可另下载 [streaming zipformer en 2023-06-26](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-2023-06-26)，模型卡同样为 Apache-2.0，只作本地对照。
