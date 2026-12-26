import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { createRenderer, effectScope, h, markRaw, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useHouseStore } from '../src/stores/house'
import { usePlayerStore } from '../src/stores/player'
import { useSocketStore } from '../src/stores/socket'
import { useSocket } from '../src/composables/useSocket'
import { useAudioPlayback } from '../src/composables/useAudioPlayback'
import { useBiliLive } from '../src/composables/useBiliLive'
import { useMusicSearch } from '../src/composables/useMusicSearch'
import { useMusicLibrary } from '../src/composables/useMusicLibrary'
import MockSockJS from './mock-sockjs'

const values = new Map<string, string>()
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
}
Object.assign(globalThis, { window: { localStorage: storage }, document: new EventTarget() })
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
const current = () => MockSockJS.opened[MockSockJS.opened.length - 1]
const song = (id: string) => ({ id, name: id, url: 'https://example.invalid/' + id, duration: 180000 })
const sends = (path: string) => current().sent.filter(frame => frame.includes('destination:' + path + '\n'))

test.beforeEach(() => {
  values.clear()
  MockSockJS.opened.length = 0
  setActivePinia(createPinia())
  useHouseStore().houseId = 'room'
})
test.afterEach(() => useSocket().disconnect())

test('握手前掉线最多重试五次，手动重连后旧连接不会重置新房间', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const socket = useSocket()
  socket.connect('room', '', 'enter')
  for (let i = 1; i <= 6; i++) {
    await flush()
    current().close()
    t.mock.timers.tick(444 * i)
  }
  assert.equal(MockSockJS.opened.length, 6)
  assert.equal(socket.musicSkipVote(), false)
  socket.reconnect()
  await flush()
  const old = current()
  old.handshake()
  socket.connect('new', 'a&b', 'enter')
  await flush()
  current().handshake()
  assert.match(current().url, /houseId=new&housePwd=a%26b/)
  old.onclose?.({ type: 'close' })
  old.frame('MUSIC', song('old'))
  t.mock.timers.tick(5000)
  assert.equal(useSocketStore().isConnected, true)
  assert.equal(usePlayerStore().music.id, undefined)
  assert.equal(MockSockJS.opened.length, 8)
  socket.disconnect()
  t.mock.timers.tick(60000)
  assert.equal(MockSockJS.opened.length, 8)
})

test('歌单沿用 QQ 来源，用户歌单和热歌榜恢复网易来源，分页重置', async () => {
  useSocket().connect('room', '', 'enter')
  await flush()
  current().handshake()
  const scope = effectScope()
  const search = scope.run(useMusicSearch)!
  search.trackPage.value = 7
  search.listSource.value = 'qq'
  search.onPickSongList({ id: '123', name: 'test' })
  const request = (path: string) => JSON.parse(sends(path).at(-1)!.split('\n\n')[1].slice(0, -1))
  assert.equal(request('/music/search').source, 'qq')
  assert.equal(request('/music/search').name, '*123')
  assert.equal(search.trackPage.value, 1)
  search.onPickUser({ userId: '456', nickname: 'user' })
  assert.equal(request('/music/searchsonglist').source, 'wy_user')
  assert.equal(search.listSource.value, 'wy')
  search.searchTop()
  assert.equal(request('/music/search').name, '*热歌榜')
  assert.equal(search.trackSource.value, 'wy')
  scope.stop()
})

test('损坏的收藏与历史可恢复，去重并保留最近 400 条', async () => {
  values.set('pickHistory', '{')
  values.set('collectMusic', '{"x": null}')
  const scope = effectScope()
  const library = scope.run(useMusicLibrary)!
  const player = usePlayerStore()
  assert.equal(library.pickHistory.value.length, 0)
  assert.equal(Object.keys(library.favoriteMap.value).length, 0)
  library.pickHistory.value = Array.from({ length: 400 }, (_, i) => ({ ...player.music, id: String(i) }))
  player.setMusic({ ...player.music, id: 'new', lyric: 'foo' })
  await nextTick()
  assert.equal(library.pickHistory.value.length, 400)
  assert.equal(library.pickHistory.value[0].lyric, '')
  library.collectMusic(player.music)
  assert.ok(library.favoriteMap.value.new)
  library.removeAllCollect()
  assert.equal(values.has('collectMusic'), false)
  scope.stop()
})

test('预加载、试听接续、单曲循环、换房与定时器清理', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const audio = {
    duration: 30, currentTime: 0, volume: 1, ended: false,
    play: async () => {}, pause() {}, load() {},
  }
  const renderer = createRenderer<any, any>({
    createElement: () => markRaw(audio), insert() {}, remove() {}, patchProp() {},
    createText: () => ({}), createComment: () => ({}), setText() {}, setElementText() {},
    parentNode: () => null, nextSibling: () => null,
  })
  let playback!: ReturnType<typeof useAudioPlayback>
  const app = renderer.createApp({
    setup() {
      playback = useAudioPlayback()
      return () => h('audio', { ref: 'audioEl' })
    },
  })
  app.mount({})
  const player = usePlayerStore()
  const socket = useSocket()
  socket.connect('room', '', 'enter')
  await flush()
  current().handshake()
  current().frame('MUSIC', { ...song('A'), pushTime: Date.now() - 8000 })
  current().frame('PICK', [song('A'), song('B')])
  await nextTick()
  playback.syncProgressFromPushTime()
  assert.ok(audio.currentTime >= 8 && audio.currentTime < 9)
  const preloaded = player.music2.url
  playback.onAudioEnded()
  t.mock.timers.tick(300)
  await nextTick()
  assert.equal(player.music.id, 'B')
  assert.equal(player.music.url, preloaded)
  assert.equal(sends('/music/skip/vote').length, 1)
  audio.currentTime = 4
  current().frame('MUSIC', song('B'))
  await nextTick()
  assert.equal(audio.currentTime, 4)
  audio.currentTime = 30
  playback.onAudioEnded()
  current().frame('MUSIC', song('B'))
  await nextTick()
  t.mock.timers.tick(3000)
  assert.equal(audio.currentTime, 0)
  assert.equal(sends('/music/skip/vote').length, 1)
  player.setLocalVolume(25)
  current().frame('VOLUMN', 120)
  assert.equal(player.volume, 100)
  current().frame('DEFAULT_PLAYLIST_INFO', { size: 7 })
  current().frame('ENTER_HOUSE_START', null)
  await nextTick()
  assert.equal(player.volume, 25)
  assert.equal(player.music.url, undefined)
  assert.equal(player.music2.url, undefined)
  assert.equal(useHouseStore().defaultPlaylistInfo, null)
  current().frame('MUSIC', song('C'))
  await nextTick()
  playback.onAudioEnded()
  app.unmount()
  t.mock.timers.tick(3000)
  assert.equal(sends('/music/skip/vote').length, 1)
})

test('换房时忽略上个房间迟到的弹幕配置并释放原房间租约', async t => {
  Object.defineProperty(globalThis, 'sessionStorage', { value: storage, configurable: true })
  const house = useHouseStore()
  const live = useBiliLive()
  const calls: string[] = []
  let resolveOld!: (response: Response) => void
  const old = new Promise<Response>(resolve => { resolveOld = resolve })
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    if (url.endsWith('/bili/room/room')) return old
    return Response.json({ code: '20000', data: { roomId: 'new', autoConnect: false } })
  })
  storage.setItem('BILI_HOLDER_ID', 'mock-window')
  const pending = live.autoConnectIfNeeded()
  live.leaseHolder.value = storage.getItem('BILI_HOLDER_ID') ?? ''
  house.houseId = 'other'
  live.leaveRoom('room')
  await live.autoConnectIfNeeded()
  resolveOld(Response.json({ code: '20000', data: { roomId: 'stale', autoConnect: true } }))
  await pending
  assert.equal(live.roomId.value, 'new')
  assert.ok(calls.some(path => path.endsWith('/bili/lease/room?holderId=mock-window')))
  assert.equal(live.autoConnect.value, false)
  assert.equal(calls.filter(path => path.includes('/bili/lease/other')).length, 0)
  live.leaveRoom('other')
})
