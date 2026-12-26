import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useSocket } from '@/composables/useSocket'
import { usePlayerStore } from '@/stores/player'
import { useToast } from '@/composables/useToast'
import { secondsToHH_mm_ss } from '@/utils/timeUtils'

/** 音频时钟、切歌与预加载。服务端 MUSIC 是最终播放状态。 */
export function useAudioPlayback() {
  const player = usePlayerStore()
  const socket = useSocket()
  const toast = useToast()
  const audioEl = useTemplateRef<HTMLAudioElement>('audioEl')
  const currentTime = ref(0)
  const albumRotate = ref(false)
  const music2Url = computed(() => player.music2.url || '')
  let fallback: ReturnType<typeof setTimeout> | undefined
  let rotate: ReturnType<typeof setTimeout> | undefined

  function voteSkip() {
    if (socket.musicSkipVote()) toast.info('已发起投票切歌')
  }

  function musicTimeUpdate(e: Event) {
    const { currentTime: time, duration } = e.target as HTMLAudioElement
    if (!player.music.url || !Number.isFinite(duration) || duration <= 0) return
    currentTime.value = time
    player.setProgress((time / duration) * 100)
    player.setTime(`${secondsToHH_mm_ss(time)} / ${secondsToHH_mm_ss(duration)}`)
  }

  function syncProgressFromPushTime() {
    const audio = audioEl.value
    const pushTime = player.music.pushTime
    if (!audio || !pushTime) return
    const offset = (Date.now() - pushTime) / 1000
    if (!Number.isFinite(offset) || offset <= 3) return
    const duration = audio.duration
    if (Number.isFinite(duration) && duration > 0 ? offset >= duration - 1 : offset > 3600) return
    audio.currentTime = offset
  }

  function onAudioEnded() {
    clearTimeout(fallback)
    const ended = player.music
    const actual = audioEl.value?.duration ?? 0
    if (!ended.url) return
    // 试听片段的实际时长明显短于推送时长，服务端无法自行感知。
    const clip = actual > 0 && ended.duration / 1000 - actual > 15
    fallback = setTimeout(() => {
      if (player.music !== ended) return
      const [first, next] = player.pick
      const url = music2Url.value
      // 只有队首仍是刚播完的歌曲时才接续。队列可能先于 MUSIC 推送到达。
      const resume = first?.id === ended.id && next && url && url !== ended.url
      if (resume) {
        player.setLyrics({})
        player.setLyric('')
        player.setMusic({ ...next, url, pushTime: Date.now() })
      }
      if (clip && socket.musicSkipVote() && !resume) toast.info('试听片段已播完，已请求切歌')
    }, clip ? 300 : 3000)
  }

  function play() {
    if (!player.music.url || !audioEl.value) return
    audioEl.value.volume = player.volume / 100
    void audioEl.value.play().catch(() => {}) // 部分浏览器需要手势解锁
  }

  function clearTimers() {
    clearTimeout(fallback)
    clearTimeout(rotate)
  }

  watch(() => player.music, (track, previous) => {
    clearTimers()
    albumRotate.value = false
    const audio = audioEl.value
    const same = track.url && track.url === previous.url
    const finished = audio && (audio.ended ||
      (Number.isFinite(audio.duration) && audio.duration > 0 && audio.currentTime >= audio.duration - 1))
    if (!same || finished) {
      currentTime.value = 0
      player.setProgress(0)
      player.setTime('00:00 / 00:00')
    }
    if (!track.url) {
      audio?.pause()
      audio?.load()
      return
    }
    // 同一首单曲循环需要从头播。若本地已接续，后端补推同一首时保持当前进度。
    if (same && finished && audio) audio.currentTime = 0
    play()
    rotate = setTimeout(() => { albumRotate.value = true }, 1000)
  }, { flush: 'post' })

  function unlock() {
    if (!player.music.url) return
    play()
    document.removeEventListener('touchstart', unlock)
  }

  onMounted(() => document.addEventListener('touchstart', unlock, { passive: true }))
  onUnmounted(() => {
    clearTimers()
    document.removeEventListener('touchstart', unlock)
  })

  return {
    albumRotate, currentTime, music2Url, musicTimeUpdate, syncProgressFromPushTime,
    markLoaded: socket.markLoaded, onAudioEnded, voteSkip,
  }
}
