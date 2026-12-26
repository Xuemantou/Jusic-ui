<template>
  <section class="pane pane-queue">
    <header class="pane__head">
      <div class="pane__title">
        <span class="text-h6">点歌队列</span>
        <span class="text-body-2 on-surface-variant">{{ pick.length }} 首待播</span>
      </div>
      <v-btn icon variant="text" title="热歌榜" @click="emit('top')">
        <v-icon>mdi-weather-sunny</v-icon>
      </v-btn>
      <v-btn icon variant="text" title="点歌历史" @click="openPickHistory = true">
        <v-icon>mdi-history</v-icon>
      </v-btn>
      <v-btn icon variant="text" title="我的收藏" @click="openFavorite = true">
        <v-icon>mdi-heart-outline</v-icon>
      </v-btn>
    </header>

    <div class="pane__body">
      <v-list v-if="pick.length" class="md3-list queue-list" lines="three">
        <v-list-item
          v-for="(row, index) in pick"
          :key="row?.id + '-' + index"
          :class="{ 'v-list-item--playing': index === 0 }"
        >
          <template #prepend>
            <div class="queue-index">
              <v-icon v-if="index === 0" size="20">mdi-volume-high</v-icon>
              <span v-else class="text-body-2">{{ index + 1 }}</span>
            </div>
          </template>

          <v-list-item-title class="text-subtitle-2">
            {{ isAdminView ? row?.name + `[${row?.id}]` : row?.name }}
          </v-list-item-title>
          <v-list-item-subtitle>
            {{ row?.artist || '—' }}
            <template v-if="row?.album"> · 《{{ row.album.name }}》</template>
          </v-list-item-subtitle>
          <v-list-item-subtitle class="queue-picker">
            <v-icon size="14" class="mr-1">mdi-account-outline</v-icon>
            {{
              isAdminView
                ? row?.nickName + (row?.sessionId ? `[${row.sessionId}]` : '')
                : row?.nickName
            }}
          </v-list-item-subtitle>

          <template #append>
            <v-btn
              v-if="index !== 0 && socketStore.good"
              icon
              size="small"
              variant="text"
              color="primary"
              title="点赞"
              @click="goodMusic(row)"
            >
              <v-icon>mdi-thumb-up-outline</v-icon>
            </v-btn>
            <v-btn
              icon
              size="small"
              variant="text"
              :color="favoriteMap[row?.id] ? 'error' : undefined"
              :title="favoriteMap[row?.id] ? '取消收藏' : '收藏'"
              @click="favoriteMap[row?.id] ? removeCollect(row) : collectMusic(row)"
            >
              <v-icon>{{ favoriteMap[row?.id] ? 'mdi-heart' : 'mdi-heart-outline' }}</v-icon>
            </v-btn>
          </template>
        </v-list-item>
      </v-list>

      <div v-else class="pane-empty">
        <v-icon size="48" class="mb-3">mdi-playlist-music</v-icon>
        <p class="text-subtitle-2">队列是空的</p>
        <p class="text-body-2 on-surface-variant">
          在聊天里输入「点歌 歌名」，或点右下角搜索点歌
        </p>
      </div>
    </div>

    <!-- 窗格主操作：点歌 -->
    <v-fab
      icon="mdi-magnify"
      color="primary-container"
      class="pane-fab"
      title="点歌"
      @click="emit('search')"
    />

    <!-- 我的收藏弹窗 -->
    <v-dialog v-model="openFavorite" max-width="600">
      <v-card>
        <v-card-title class="d-flex align-center">
          <span>我的收藏</span>
          <v-spacer />
          <v-btn size="small" variant="text" color="error" @click="removeAllCollect">清空</v-btn>
          <v-btn icon size="small" variant="text" @click="openFavorite = false">
            <v-icon>mdi-close</v-icon>
          </v-btn>
        </v-card-title>
        <v-card-text>
          <v-list max-height="420" class="overflow-y-auto">
            <v-list-item v-for="(item, key) in favoriteMap" :key="key">
              <v-list-item-title>{{ item.name }}</v-list-item-title>
              <v-list-item-subtitle>{{ item.artist }}</v-list-item-subtitle>
              <template #append>
                <v-btn icon size="small" variant="text" color="error" @click="removeCollect(item)">
                  <v-icon>mdi-heart-off</v-icon>
                </v-btn>
              </template>
            </v-list-item>
          </v-list>
        </v-card-text>
      </v-card>
    </v-dialog>

    <!-- 点歌历史弹窗 -->
    <v-dialog v-model="openPickHistory" max-width="600">
      <v-card>
        <v-card-title class="d-flex align-center">
          <span>点歌历史</span>
          <v-spacer />
          <v-btn size="small" variant="text" color="error" @click="clearPickHistory">清空</v-btn>
          <v-btn icon size="small" variant="text" @click="openPickHistory = false">
            <v-icon>mdi-close</v-icon>
          </v-btn>
        </v-card-title>
        <v-card-text>
          <v-list max-height="420" class="overflow-y-auto">
            <v-list-item v-for="(item, i) in pickHistory" :key="item.id + '-' + i">
              <v-list-item-title>{{ item.name }}</v-list-item-title>
              <v-list-item-subtitle>{{ item.artist }}</v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </v-card-text>
      </v-card>
    </v-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { usePlayerStore } from '@/stores/player'
import { useSocketStore } from '@/stores/socket'
import { useMusicLibrary } from '@/composables/useMusicLibrary'
import { useSocket } from '@/composables/useSocket'
import { useToast } from '@/composables/useToast'
import type { Music } from '@/types/music'

const emit = defineEmits<{ search: []; top: [] }>()
const playerStore = usePlayerStore()
const socketStore = useSocketStore()
const { send } = useSocket()
const toast = useToast()
const { pickHistory, favoriteMap, collectMusic, removeCollect, clearPickHistory, removeAllCollect } =
  useMusicLibrary()
const pick = computed(() => playerStore.pick)
const isAdminView = computed(() => socketStore.isRoot || socketStore.isAdmin)
const openPickHistory = ref(false)
const openFavorite = ref(false)

function goodMusic(row: Music) {
  if (!send(`/music/good/${row.id}`)) return
  toast.success(`[${row.id}]${row.name} - 已发送点赞请求`)
}
</script>

<style scoped>
.pane__head {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 12px 8px 12px 20px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}
.pane__title {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
.pane__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  /* 必须显式写 overflow-x：按 CSS 规范，只声明 overflow-y:auto 时
     overflow-x 会被一并计算成 auto，于是内容稍宽就多出一条横向滚动条。 */
  overflow-x: hidden;
}
.pane-fab {
  position: absolute;
  right: 20px;
  bottom: 20px;
}

.pane-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 64px 24px;
  text-align: center;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* ==========================================================================
   窗格二：点歌队列
   ========================================================================== */
.queue-list {
  background: transparent;
}
.queue-index {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  margin-right: 8px;
  border-radius: 50%;
  color: rgb(var(--v-theme-on-surface-variant));
  font-variant-numeric: tabular-nums;
}
.queue-picker {
  display: flex;
  align-items: center;
  opacity: 0.8;
}
</style>
