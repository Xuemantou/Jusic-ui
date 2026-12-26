import { ref, watch } from 'vue'
import { usePlayerStore } from '@/stores/player'
import type { Music } from '@/types/music'

function load(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null')
  } catch {
    return null
  }
}

function save(key: string, value?: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 存储配额耗尽时仍可在本次会话里收藏、播放。
    console.warn('[jusic] 无法保存本地记录', key)
  }
}

function validTrack(value: unknown): value is Music {
  return !!value && typeof value === 'object' && !!(value as Music).id
}

export function useMusicLibrary() {
  const player = usePlayerStore()
  const history = load('pickHistory')
  const favorites = load('collectMusic')
  const pickHistory = ref<Music[]>(Array.isArray(history) ? history.filter(validTrack).slice(0, 400) : [])
  const favoriteMap = ref<Record<string, Music>>(Object.create(null))
  if (favorites && typeof favorites === 'object' && !Array.isArray(favorites)) {
    for (const item of Object.values(favorites)) {
      if (validTrack(item)) favoriteMap.value[item.id] = item
    }
  }

  function collectMusic(row: Music) {
    favoriteMap.value[row.id] = { ...row, pickTime: Date.now() }
    save('collectMusic', favoriteMap.value)
  }

  function removeCollect(row: Music) {
    delete favoriteMap.value[row.id]
    save('collectMusic', favoriteMap.value)
  }

  function clearPickHistory() {
    pickHistory.value = []
    save('pickHistory')
  }

  function removeAllCollect() {
    favoriteMap.value = Object.create(null)
    save('collectMusic')
  }

  watch(() => player.music.id, (id) => {
    if (!id) return
    const remaining = pickHistory.value.filter(item => item.id !== id)
    pickHistory.value = [{ ...player.music, lyric: '' }, ...remaining.slice(0, 399)]
    save('pickHistory', pickHistory.value)
  }, { immediate: true })

  return { pickHistory, favoriteMap, collectMusic, removeCollect, clearPickHistory, removeAllCollect }
}
