<template>
  <div>
    <!-- 背景：首页使用可替换的背景图 -->
    <div
      v-if="!isPlay"
      class="page-bg"
      :style="{ backgroundImage: `url(${homeBackground})` }"
    >
      <div class="page-bg-mask" :style="{ opacity: homeBackgroundMask }" />
    </div>
    <!-- 背景：播放页使用当前专辑封面模糊（动态） -->
    <div v-else-if="albumBlurEnabled" class="album-bg">
      <img
        v-if="music.pictureUrl"
        :src="music.pictureUrl"
        alt=""
        :style="{ opacity: albumBlurOpacity }"
      />
    </div>

    <MusicLobby
      v-if="!isPlay"
      :joining="joining"
      @enter="enterHomeHouse"
      @create="createHomeHouse"
      @open-profile="openProfile = true"
      @open-download="openDownload = true"
    />
    <!-- 宽屏：三窗格常驻；窄屏：单窗格 + 底部导航栏 + mini player -->
    <template v-else>
      <Navigation
        :musichouse="houseStore.musichouse"
        @open-share-dialog="openShare = true"
        @open-house-admin="openHouseAdmin = true"
        @open-profile="openProfile = true"
      />

      <v-main class="content-layer">
        <div class="page-panes" :class="lgAndUp ? 'page-panes--wide' : 'page-panes--compact'">
          <NowPlayingPane
            v-show="lgAndUp || activePane === 'player'"
            :current-time="currentTime"
            :album-rotate="albumRotate"
            @skip="voteSkip"
          />
          <MusicQueuePane
            v-show="lgAndUp || activePane === 'queue'"
            @search="openSearch = true"
            @top="searchTop"
          />

          <!-- 窗格三：聊天（ChatPanel 自身即窗格内容） -->
          <section v-show="lgAndUp || activePane === 'chat'" class="pane pane-chat">
            <div class="pane-chat__bar">
              <v-btn
                color="primary"
                variant="tonal"
                block
                prepend-icon="mdi-home-group"
                @click="openHouse = true"
              >
                听歌房
              </v-btn>
            </div>
            <ChatPanel
              @open-search="openSearch = true"
              @open-song-list="openSongList = true"
              @open-user-search="openUserSearch = true"
              @open-bili="openHouseAdmin = true"
            />
          </section>
        </div>

        <!-- 窄屏 mini player：切到队列/聊天窗格时仍能看到在播什么，并可投票切歌 -->
        <div v-if="!lgAndUp" class="mini-player">
          <v-img
            :src="music.pictureUrl || logo"
            cover
            width="40"
            height="40"
            class="mini-player__cover"
          />
          <div class="mini-player__meta">
            <div class="text-subtitle-2 text-truncate">{{ music?.name || '暂无播放' }}</div>
            <div class="text-caption on-surface-variant text-truncate">{{ music?.artist || '—' }}</div>
          </div>
          <v-btn icon variant="text" title="投票切歌" @click="voteSkip">
            <v-icon>mdi-skip-next</v-icon>
          </v-btn>
        </div>
      </v-main>

      <!-- 窄屏底部导航（MD3 navigation bar）：窗格切换的载体 -->
      <v-bottom-navigation v-if="!lgAndUp" v-model="activePane" :height="80" class="md3-navbar">
        <v-btn value="player">
          <span class="md3-nav-item">
            <span class="md3-nav-indicator"><v-icon>mdi-music-circle-outline</v-icon></span>
            <span class="md3-nav-label">正在播放</span>
          </span>
        </v-btn>
        <v-btn value="queue">
          <span class="md3-nav-item">
            <span class="md3-nav-indicator"><v-icon>mdi-playlist-music</v-icon></span>
            <span class="md3-nav-label">点歌队列</span>
          </span>
        </v-btn>
        <v-btn value="chat">
          <span class="md3-nav-item">
            <span class="md3-nav-indicator">
              <v-badge
                :content="unread"
                :model-value="unread > 0"
                color="error"
                offset-x="4"
                offset-y="2"
              >
                <v-icon>mdi-chat-outline</v-icon>
              </v-badge>
            </span>
            <span class="md3-nav-label">聊天</span>
          </span>
        </v-btn>
      </v-bottom-navigation>

      <SearchDialog v-model="openSearch" v-model:source="trackSource" v-model:page="trackPage" />
      <SongListDialog v-model="openSongList" v-model:source="listSource" @pick="onPickSongList" />
      <UserSearchDialog v-model="openUserSearch" @pick-user="onPickUser" />
      <!-- 听歌房抽屉 -->
      <HouseDialog v-model="openHouse" @open-admin="openHouseAdmin = true" />
      <!-- 房间管理面板 -->
      <HouseAdminDialog v-model="openHouseAdmin" />
      <!-- 分享弹窗 -->
      <ShareDialog v-model="openShare" />
    </template>

    <!-- 个人设置：首页与播放页都能打开，故放在两个分支之外 -->
    <UserProfileDialog v-model="openProfile" />
    <!-- 「下载 APP」占位页（APP 开发中，先给说明） -->
    <AppDownloadDialog v-model="openDownload" />

    <!-- 音频播放器 -->
    <audio
      ref="audioEl"
      :src="music.url || undefined"
      :volume="playerStore.volume / 100"
      preload="auto"
      autoplay
      @timeupdate="musicTimeUpdate"
      @loadedmetadata="syncProgressFromPushTime"
      @canplaythrough="markLoaded"
      @ended="onAudioEnded"
      style="display: none"
    />
    <!-- 仅预加载下一首，播放切换由 useAudioPlayback 统一处理。 -->
    <audio
      :src="music2Url || undefined"
      :volume="playerStore.volume / 100"
      preload="auto"
      style="display: none"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useDisplay } from 'vuetify'
import { storeToRefs } from 'pinia'
import MusicLobby from '@/components/music/MusicLobby.vue'
import NowPlayingPane from '@/components/music/NowPlayingPane.vue'
import MusicQueuePane from '@/components/music/MusicQueuePane.vue'
import Navigation from '@/components/Navigation.vue'
import ChatPanel from '@/components/ChatPanel.vue'
import SearchDialog from '@/components/SearchDialog.vue'
import SongListDialog from '@/components/SongListDialog.vue'
import UserSearchDialog from '@/components/UserSearchDialog.vue'
import HouseDialog from '@/components/HouseDialog.vue'
import HouseAdminDialog from '@/components/HouseAdminDialog.vue'
import UserProfileDialog from '@/components/UserProfileDialog.vue'
import AppDownloadDialog from '@/components/AppDownloadDialog.vue'
import ShareDialog from '@/components/ShareDialog.vue'
import { useRoomSession } from '@/composables/useRoomSession'
import { useAudioPlayback } from '@/composables/useAudioPlayback'
import { useMusicSearch } from '@/composables/useMusicSearch'
import { usePlayerStore } from '@/stores/player'
import { useHouseStore } from '@/stores/house'
import { useChatStore } from '@/stores/chat'
import {
  albumBlurEnabled,
  albumBlurOpacity,
  homeBackground,
  homeBackgroundMask,
} from '@/config/appearance'
import logo from '@/assets/images/logo.png'

const houseStore = useHouseStore()
const playerStore = usePlayerStore()
const chatStore = useChatStore()
const { music } = storeToRefs(playerStore)
const { isPlay, joining, enterHomeHouse, createHomeHouse } = useRoomSession()
const {
  currentTime, albumRotate, music2Url, musicTimeUpdate, syncProgressFromPushTime,
  markLoaded, onAudioEnded, voteSkip,
} = useAudioPlayback()
const {
  openSearch, openSongList, openUserSearch, trackSource, listSource, trackPage,
  onPickSongList, onPickUser, searchTop,
} = useMusicSearch()

const { lgAndUp } = useDisplay()
/** 窄屏单窗格布局下的当前窗格；宽屏三窗格常驻，此状态不参与渲染 */
const activePane = ref<'player' | 'queue' | 'chat'>('player')
/** 窄屏时聊天不在前台期间的未读消息数，作为底部导航的徽标 */
const unread = ref(0)
const openShare = ref(false)
const openHouse = ref(false)
/** 房间管理面板（宽屏 app bar 与听歌房抽屉都能打开） */
const openHouseAdmin = ref(false)
/** 个人设置（昵称 / 默认音源，均持久化在本机） */
const openProfile = ref(false)
/** 「下载 APP」占位弹窗（APP 尚未开发，先给个说明页） */
const openDownload = ref(false)

// 聊天记录到达 300 条后会裁剪，长度不再变化，用最后一条消息的递增 id 计算增量。
watch(
  () => chatStore.data[chatStore.data.length - 1]?.id,
  (id, prev) => {
    if (isPlay.value && !lgAndUp.value && activePane.value !== 'chat' && id) {
      unread.value += prev ? Math.max(0, id - prev) : 1
    }
  },
)
watch([activePane, lgAndUp], () => {
  if (lgAndUp.value || activePane.value === 'chat') unread.value = 0
})

watch(() => houseStore.houseId, () => {
  activePane.value = 'player'
  unread.value = 0
  openHouseAdmin.value = false
  openShare.value = false
  openHouse.value = false
})
</script>

<style scoped>
/* ==========================================================================
   背景层
   ========================================================================== */
/* 首页背景（可替换：内置图 / VITE_BG_IMAGE / localStorage）
 * 注意：不能用负 z-index —— v-application 有不透明背景且不创建 stacking context，
 * 负值会让背景层掉到它下面被遮住。这里用 z-index:0，内容层用 z-index:1。 */
.page-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
}
.page-bg-mask {
  position: absolute;
  inset: 0;
  background: rgb(var(--v-theme-scrim));
}

/* 播放页动态背景：当前专辑封面放大 + 模糊 */
.album-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  background: rgb(var(--v-theme-background));
}
.album-bg img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: blur(24px);
  transform: scale(1.15);
}

/* 内容层：必须高于背景层 */
.content-layer {
  position: relative;
  z-index: 1;
}

/* ==========================================================================
   播放页：窗格（pane）骨架
   ========================================================================== */
/* 高度 = 视口 - 顶栏 - 底栏。--v-layout-top/bottom 由 Vuetify 写在 v-main 上，
   本元素是 v-main 的子节点，直接继承，无需自己算 app bar 高度。 */
.page-panes {
  display: grid;
  height: calc(100vh - var(--v-layout-top, 64px) - var(--v-layout-bottom, 0px));
  height: calc(100dvh - var(--v-layout-top, 64px) - var(--v-layout-bottom, 0px));
}
/* 宽屏：正在播放 | 队列 | 聊天 三窗格常驻（MD3 supporting-pane 布局） */
.page-panes--wide {
  grid-template-columns: minmax(300px, 360px) minmax(0, 1fr) minmax(320px, 400px);
}
/* 窄屏：单窗格 + 底部导航；底部再留出 mini player 的高度 */
.page-panes--compact {
  grid-template-columns: minmax(0, 1fr);
  padding-bottom: 64px;
}

.pane {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  /* 半透明 surface：MD3 的内容面必须保证文字对比度，
     0.92 的不透明度只让背景氛围透出来一点，不牺牲可读性。 */
  background: rgba(var(--v-theme-surface), 0.92);
  backdrop-filter: blur(18px);
}
/* 窗格之间用 outline 分隔，而不是卡片间距——MD3 的窗格是面，不是卡 */
.page-panes--wide .pane + .pane {
  border-left: 1px solid rgb(var(--v-theme-outline-variant));
}

/* ==========================================================================
   窗格三：聊天
   ========================================================================== */
.pane-chat__bar {
  padding: 12px 16px 0;
}
.pane-chat :deep(.chat-panel) {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

/* ==========================================================================
   窄屏：mini player + 底部导航（MD3 navigation bar）
   ========================================================================== */
.mini-player {
  position: fixed;
  right: 0;
  left: 0;
  /* 紧贴在底部导航之上；变量继承自 v-main，宽屏无底部导航时为 0 */
  bottom: var(--v-layout-bottom, 80px);
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 64px;
  padding: 0 8px 0 12px;
  background: rgba(var(--v-theme-surface-container), 0.96);
  backdrop-filter: blur(18px);
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}
.mini-player__cover {
  flex: none;
  border-radius: var(--v-shape-sm);
}
.mini-player__meta {
  flex: 1 1 auto;
  min-width: 0;
}
</style>
