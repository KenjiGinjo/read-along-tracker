# read-along-tracker

Align the current transcript to an English reference sentence and return a status for each word.

[Vocalace](https://www.vocalace.com/) uses this for live read-along, marking each word before the recording is submitted. That flow is described on [Live speech recognition](https://www.vocalace.com/live-speech/).

Demo: <https://kenjiginjo.github.io/read-along-tracker/>. That page loads the smaller int8 model, about 69 MB, plus the 11 MB wasm runtime.

## Install

```bash
npm install read-along-tracker
```

In a terminal, install asks where to save the speech model. Enter a path relative to the current project, such as `public/runtime`. Do not enter an absolute path. The download is about 180 MB and is checked with SHA-256. An existing copy in that directory is left in place. Use `public/runtime` from the page like this:

```js
listen({ url: '/runtime/' })
```

If install is not running in a terminal, it does not ask. Set the model's relative path with `READ_ALONG_MODEL_RELATIVE_PATH=public/runtime`, or run `npx read-along-fetch public/runtime` later.

```js
import { trackSentence } from 'read-along-tracker'

const session = trackSentence('Please close the door.')
const live = session.update('Please close the door.')
const done = session.finish()
```

`update(transcript)` realigns the whole transcript. When recognition arrives in parts, pass the accumulated text. Only English letters, digits, and apostrophes are kept. A reference longer than 200 words, or a transcript longer than 2,000 words or 20,000 characters, throws `RangeError`.

A written amount matches the spoken number and its unit. `200 meters` matches `two hundred meters`. `10 ml` matches `ten milliliters`. `$15` matches `fifteen dollars`, and `two hundred` alone matches `$200`. `¥200` matches `two hundred yen`. A different unit does not match, so `two hundred dollars` does not match `200 meters`. Units cover length, volume, weight, time, dollars, and yen, including `ml`, `km`, `cm`, `mm`, `kg`, and `mg`.

The browser can listen directly, using the model saved at install time. `url` is the address where the page serves that folder. HTTPS is required. `onProgress` reports model loading.

```js
const session = trackSentence('Please close the door.')
const stop = await session.listen({
  url: '/runtime/',
  onProgress(loaded, total) {},
  onUpdate(view) {},
})
```

`onUpdate` runs when the transcript changes and receives the same value as `update`. The result freezes when the sentence ends or when `stop()` is called.

## Result

From a real recording of `This is a small house.` heard as `THIS IS A VERY SMALL HOUSE`, `finish` returns:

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

In the same set of recordings, `Please close the door.` heard as `PLEASE BANANA` has no extra word. `close` is `{ status: 'preview', heard: 'banana', unclear: true }`, `the` and `door.` stay `pending`, and `extras` is `[]`.

`words` has one entry for each reference word. `status` is `pending`, `preview`, `matched`, `missed`, or `wrong`. `heard` appears only for a substitution.

`extras` are words that were read but are not in the reference. `at` is the gap: below `words.length` it sits before that word, and equal to `words.length` it sits after the sentence. `very` above sits before `small`. An extra word at the end has `at === words.length`. After `Please close the door blah` settles, that is `[{ text: 'blah', at: 4, unclear: true }]`.

`unclear` appears only on the unmatched word or on an extra word.

`preview` means the word is not stable yet. `missed` and `wrong` become final when a later word matches, or when `finish` is called. Repeats, pauses, and rereading are not `wrong`.

`finish` freezes the current result. Later calls to `update` do not change it.

## Develop

```bash
npm test
npm run fetch-runtime -- runtime
npm start
```

Open <http://127.0.0.1:4173>. The command above downloads the sherpa-onnx v1.12.22 English streaming model into `runtime/`, about 180 MB, and checks the SHA-256 published with that release. This repository's page uses `listen({ url: '/runtime/' })`. Loading needs about 512 MB of memory.

## License

The code and documentation in this repository are [MIT](LICENSE).

The demo downloads [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) v1.12.22, which is Apache-2.0. The English model in that package is [streaming zipformer en 2023-06-21](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-2023-06-21). Its model card is Apache-2.0. The weights are not stored in this repository. ONNX Runtime inside the package is MIT.

`scripts/fetch-model-68.mjs` can download [streaming zipformer en 2023-06-26](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-2023-06-26) for a local comparison. Its model card is also Apache-2.0.
