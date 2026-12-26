import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useSocket } from '@/composables/useSocket'
import { useBiliLive } from '@/composables/useBiliLive'
import { useToast } from '@/composables/useToast'
import { useHouseStore } from '@/stores/house'
import { usePlayerStore } from '@/stores/player'
import { SUCCESS_CODE } from '@/types/message'
import type { House } from '@/types/house'
import http from '@/utils/http'

/** 首页 HTTP 请求、分享链接直达和房间连接的生命周期。 */
export function useRoomSession() {
  const house = useHouseStore()
  const player = usePlayerStore()
  const socket = useSocket()
  const live = useBiliLive()
  const toast = useToast()
  const isPlay = ref(false)
  const joining = ref(false)
  const controller = new AbortController()
  const { signal } = controller

  async function getHomeHouses() {
    try {
      const { data } = await http.post('/house/search', {}, { signal })
      if (signal.aborted || isPlay.value) return
      if (data.code != SUCCESS_CODE) return toast.error(data.message)
      const rooms: House[] = Array.isArray(data.data) ? data.data : []
      if (rooms[0]?.announce?.content) toast.info(rooms[0].announce.content)
      house.setHomeHouses(rooms)
    } catch {
      if (!signal.aborted && !isPlay.value) toast.error('加载房间列表失败，请刷新重试')
    }
  }

  function startSession(id: string, name: string, password: string, type: string, adminPwd = '') {
    house.houseId = id
    house.housePwd = password
    house.connectType = type
    house.setAdminPwdCache(adminPwd)
    house.setMusichouse(name)
    isPlay.value = true
    socket.connect(id, password, type)
  }

  // 分享链接查询、进房和创建共用互斥标记，避免多次点击导致旧的响应覆盖当前房间。
  async function join(action: () => Promise<void>) {
    if (joining.value || isPlay.value) return
    joining.value = true
    try {
      await action()
    } catch {
      if (!signal.aborted) toast.error('连接房间失败，请稍后重试')
    } finally {
      joining.value = false
    }
  }

  async function enter(id: string, name: string, password: string) {
    const { data } = await http.post('/house/enter', { id, password }, { signal })
    if (signal.aborted) return
    if (data.code != SUCCESS_CODE) return toast.error(data.message)
    startSession(id, name, password, 'enter')
  }

  function enterHomeHouse(room: House) {
    if (joining.value) return
    const password = room.needPwd ? window.prompt('请输入房间密码', '') : ''
    if (password !== null) void join(() => enter(room.id, room.name, password))
  }

  function createHomeHouse() {
    const form = { ...house.homeHouse }
    void join(async () => {
      const { data } = await http.post('/house/add', form, { signal })
      if (signal.aborted) return
      if (data.code != SUCCESS_CODE) return toast.error(data.message)
      startSession(data.data, form.name, form.password, '', form.adminPwd)
    })
  }

  function leave() {
    isPlay.value = false
    socket.setTimeToClose(0)
    socket.disconnect()
    house.houseId = ''
    house.housePwd = ''
    house.setAdminPwdCache('')
    void getHomeHouses()
  }

  watch(() => player.music.id, live.onSongChanged)
  watch(() => house.houseId, (id, previous) => {
    if (previous) live.leaveRoom(previous)
    if (id) void live.autoConnectIfNeeded()
  })

  onMounted(() => {
    socket.setCloseHook(leave)
    void getHomeHouses()
    const query = new URLSearchParams(window.location.search)
    const id = query.get('houseId')
    if (id) void join(async () => {
      const { data } = await http.post('/house/get', { id }, { signal })
      if (signal.aborted) return
      if (data.code != SUCCESS_CODE) return toast.error(data.message)
      await enter(id, data.data.name, query.get('housePwd') || '')
    })
  })

  onUnmounted(() => {
    controller.abort()
    socket.setCloseHook(null)
    socket.setTimeToClose(0)
    socket.disconnect()
    if (house.houseId) live.leaveRoom(house.houseId)
    house.houseId = ''
    house.setAdminPwdCache('')
  })

  return { isPlay, joining, enterHomeHouse, createHomeHouse }
}
