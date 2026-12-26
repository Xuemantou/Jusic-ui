import { ref, watch } from 'vue'
import { useSearchStore } from '@/stores/search'
import { useHouseStore } from '@/stores/house'
import { useSocket } from '@/composables/useSocket'
import type { SongList, UserInfo } from '@/types/music'

/** 保持用户 → 歌单 → 曲目之间的音源、关键字和第一页一致。 */
export function useMusicSearch() {
  const { send } = useSocket()
  const search = useSearchStore()
  const house = useHouseStore()
  const openSearch = ref(false)
  const openSongList = ref(false)
  const openUserSearch = ref(false)
  const trackSource = ref('wy')
  const listSource = ref('wy')
  const trackPage = ref(1)

  function showTracks(name: string, source: string) {
    trackPage.value = 1
    trackSource.value = source
    search.setKeyword(name)
    openSearch.value = true
    send('/music/search', { name, sendTime: Date.now(), source, pageIndex: 1, pageSize: 10 })
  }

  function onPickSongList(row: SongList) {
    openSongList.value = false
    showTracks('*' + row.id, listSource.value)
  }

  function onPickUser(row: UserInfo) {
    openUserSearch.value = false
    listSource.value = 'wy'
    search.setGdKeyword(row.userId)
    openSongList.value = true
    send('/music/searchsonglist', {
      name: row.userId, sendTime: Date.now(), source: 'wy_user', pageIndex: 1, pageSize: 10,
    })
  }

  watch(() => house.houseId, () => {
    openSearch.value = openSongList.value = openUserSearch.value = false
  })

  return {
    openSearch, openSongList, openUserSearch, trackSource, trackPage, listSource,
    onPickSongList, onPickUser, searchTop: () => showTracks('*热歌榜', 'wy'),
  }
}
