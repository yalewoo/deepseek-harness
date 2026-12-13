// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from 'vitest'
import { $getRoot, $getSelection, $isRangeSelection } from 'lexical'
import { DraftEditorRuntime } from '../src/client/input/editor/runtime.ts'
import { registerComposerKeymap } from '../src/client/input/editor/keymap.ts'
import { focusDraftEditor } from '../src/client/input/editor/view-binding.ts'

const platform = vi.hoisted(() => ({ android: true }))
vi.mock('lexical', async importOriginal => ({
  ...await importOriginal<typeof import('lexical')>(),
  get IS_ANDROID() { return platform.android },
}))

it.each([
  { android: true, text: '你', data: '你', start: 0, end: 1, collapsed: true },
  { android: true, text: '你好', data: '你好', start: 2, end: 0, collapsed: true },
  { android: true, text: '你好', data: '好', start: 1, end: 2, collapsed: true },
  { android: true, text: '你', data: '', start: 0, end: 1, collapsed: false },
  { android: true, text: '你好', data: '你', start: 0, end: 2, collapsed: false },
  { android: true, text: '你', data: '你', start: 1, end: 1, collapsed: true },
  { android: true, text: '你', data: '你', start: 0, end: 1, collapsed: false, outside: true },
  { android: false, text: '你', data: '你', start: 0, end: 1, collapsed: false },
])('finishes an Android candidate without retaining its replacement range: %j', async (testCase) => {
  platform.android = testCase.android
  const geometry = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
  onTestFinished(() => {
    if (geometry === undefined) Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
    else Object.defineProperty(Range.prototype, 'getBoundingClientRect', geometry)
  })
  const root = document.createElement('div')
  root.setAttribute('contenteditable', 'true')
  root.tabIndex = 0
  document.body.append(root)
  onTestFinished(() => { root.remove() })
  const runtime: DraftEditorRuntime = new DraftEditorRuntime({
    onUpdate: () => { runtime.refreshProjection() },
    openReference: () => false,
    lexicon: () => new Map(), resolveLexicon: () => undefined,
    quoteLabels: () => ({ remove: 'Remove quote' }),
  })
  onTestFinished(runtime.register())
  const { editor } = runtime
  editor.setRootElement(root)
  onTestFinished(registerComposerKeymap(editor, {
    arbitrate: () => 'pass', space: () => false, dismissPopup: () => {},
    recallHistory: () => false,
    canSubmit: () => true, submit: () => {}, intakeFiles: () => {}, pasteText: () => {},
  }))
  runtime.setDraft('sent message')
  runtime.clearCommittedDraft(() => null)
  focusDraftEditor(editor, () => {})
  runtime.setDraft(testCase.text)
  editor.update(() => {
    $getRoot().getAllTextNodes()[0]!.select(testCase.start, testCase.end)
  }, { discrete: true })
  if ('outside' in testCase && testCase.outside) {
    const outside = document.createElement('button')
    document.body.append(outside)
    onTestFinished(() => { outside.remove() })
    outside.focus()
  }
  root.dispatchEvent(new CompositionEvent('compositionend', { data: testCase.data, bubbles: true }))
  await Promise.resolve()
  editor.read(() => {})
  if ('outside' in testCase && testCase.outside) {
    expect(document.activeElement).not.toBe(root)
    return
  }
  const selection = editor.getEditorState().read(() => {
    const selected = $getSelection()
    if (!$isRangeSelection(selected)) throw new Error('Expected a Composer range selection')
    return { collapsed: selected.isCollapsed(), anchor: selected.anchor.offset, focus: selected.focus.offset }
  })
  expect(selection.collapsed).toBe(testCase.collapsed)
  if (testCase.collapsed) {
    expect(selection.anchor).toBe(Math.max(testCase.start, testCase.end))
    runtime.paste('啊')
    expect(root.textContent).toBe(`${testCase.text}啊`)
  }
})
