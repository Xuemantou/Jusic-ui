<template>
  <div class="home-page content-layer">
    <header class="home-appbar">
      <v-icon color="primary" size="28" class="mr-3">mdi-music-circle</v-icon>
      <span class="text-h6">一起听歌吧</span>
      <v-spacer />
      <!-- 首页不渲染 Navigation（那是播放页的 app-bar），故外观入口需单独放一份 -->
      <ThemeMenu />
      <v-btn icon variant="text" title="个人设置" @click="emit('open-profile')">
        <v-icon>mdi-account-cog-outline</v-icon>
      </v-btn>
      <v-btn icon variant="text" title="下载 APP" @click="emit('open-download')">
        <v-icon>mdi-android</v-icon>
      </v-btn>
    </header>

    <main class="home-main">
      <div class="home-hero">
        <h1 class="text-h2">一起听歌吧</h1>
        <p class="text-body-1 on-surface-variant">
          和朋友在同一个房间同步听歌、点歌、聊天
        </p>
      </div>

      <div class="home-filters">
        <v-text-field
          v-model="houseSearch"
          placeholder="搜索房间…"
          prepend-inner-icon="mdi-magnify"
          variant="solo"
          flat
          density="comfortable"
          hide-details
          class="md3-search-bar home-filters__search"
        />
        <v-switch v-model="houseHide" label="隐藏空房" color="primary" hide-details density="compact" />
      </div>

      <section class="home-section">
        <div class="home-section__head">
          <span class="text-subtitle-1">加入房间</span>
          <span class="text-body-2 on-surface-variant">
            {{ filteredHomeHouses.length }} 个房间可选
          </span>
        </div>

        <v-list v-if="filteredHomeHouses.length" class="md3-list home-house-list" lines="two">
          <v-list-item
            v-for="house in filteredHomeHouses"
            :key="house.id"
            class="home-house"
            @click="emit('enter', house)"
          >
            <template #prepend>
              <v-avatar
                :color="house.needPwd ? 'tertiary-container' : 'primary-container'"
                size="40"
              >
                <v-icon :color="house.needPwd ? 'on-tertiary-container' : 'on-primary-container'">
                  {{ house.needPwd ? 'mdi-lock' : 'mdi-lock-open-variant' }}
                </v-icon>
              </v-avatar>
            </template>
            <v-list-item-title class="text-subtitle-1">{{ house.name }}</v-list-item-title>
            <v-list-item-subtitle>{{ house.desc || '暂无描述' }}</v-list-item-subtitle>
            <template #append>
              <v-chip size="small" variant="tonal" color="primary" prepend-icon="mdi-account">
                {{ house.population || 0 }}
              </v-chip>
              <v-icon class="ml-1" color="on-surface-variant">mdi-chevron-right</v-icon>
            </template>
          </v-list-item>
        </v-list>

        <div v-else class="home-empty">
          <v-icon size="48" class="mb-3">mdi-music-note-off</v-icon>
          <p class="text-subtitle-2">还没有可选房间</p>
          <p class="text-body-2 on-surface-variant">点右下角的按钮创建一个吧</p>
        </div>
      </section>
    </main>

    <!-- MD3 主操作：FAB（一屏一主操作，创建房间是首页唯一的主操作） -->
    <v-fab
      icon="mdi-plus"
      size="large"
      color="primary-container"
      class="home-fab"
      title="创建房间"
      @click="openCreateHouse = true"
    />

    <v-dialog v-model="openCreateHouse" max-width="560">
      <v-card>
        <v-card-item class="pt-4">
          <template #prepend>
            <v-avatar color="tertiary-container" size="40">
              <v-icon color="on-tertiary-container">mdi-plus</v-icon>
            </v-avatar>
          </template>
          <v-card-title class="text-h6">创建房间</v-card-title>
          <v-card-subtitle>新建一个听歌房，邀请朋友一起听</v-card-subtitle>
        </v-card-item>

        <v-card-text class="pt-2">
          <v-text-field
            v-model="homeHouse.name"
            label="房间名称"
            variant="outlined"
            density="comfortable"
            hide-details
            class="mb-4"
          />
          <v-text-field
            v-model="homeHouse.desc"
            label="房间描述"
            variant="outlined"
            density="comfortable"
            hide-details
            class="mb-4"
          />
          <v-text-field
            v-if="homeHouse.needPwd"
            v-model="homeHouse.password"
            label="房间密码"
            type="password"
            variant="outlined"
            density="comfortable"
            hide-details
            class="mb-4"
          />
          <!-- 管理员密码：进入本房间管理面板用，创建时必填 -->
          <v-text-field
            v-model="homeHouse.adminPwd"
            label="房间管理员密码（至少4位）"
            type="password"
            variant="outlined"
            density="comfortable"
            hide-details
            hint="用于进入该房间的管理面板，请记牢"
            persistent-hint
            class="mb-4"
          />
          <div class="d-flex align-center flex-wrap ga-6">
            <v-switch
              v-model="homeHouse.needPwd"
              label="房间密码"
              color="primary"
              hide-details
              density="compact"
            />
            <v-switch
              v-model="homeHouse.enableStatus"
              label="房间永存"
              color="primary"
              hide-details
              density="compact"
            />
          </div>
        </v-card-text>

        <v-card-actions class="px-4 pb-4">
          <v-spacer />
          <v-btn variant="text" @click="openCreateHouse = false">取消</v-btn>
          <v-btn
            color="primary"
            variant="flat"
            size="large"
            prepend-icon="mdi-plus"
            :loading="joining"
            @click="emit('create')"
          >
            创建房间
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import ThemeMenu from '@/components/ThemeMenu.vue'
import { useHouseStore } from '@/stores/house'
import type { House } from '@/types/house'

defineProps<{ joining: boolean }>()
const emit = defineEmits<{
  'open-profile': []
  'open-download': []
  enter: [house: House]
  create: []
}>()

const houseStore = useHouseStore()
const openCreateHouse = ref(false)
const houseSearch = ref('')
const houseHide = ref(false)
const filteredHomeHouses = computed(() => {
  return houseStore.homeHouses.filter((h) => {
    return (
      h.name.toLowerCase().includes(houseSearch.value.toLowerCase()) &&
      (houseHide.value ? (h.population ?? 0) > 0 : true)
    )
  })
})

const homeHouse = computed(() => houseStore.homeHouse)
</script>

<style scoped>
/* ==========================================================================
   首页：MD3 small app bar + 大标题 + search bar + 列表 + FAB
   ========================================================================== */
.home-appbar {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 64px;
  max-width: 1100px;
  margin: 0 auto;
  padding: 0 8px 0 16px;
}

.home-main {
  max-width: 1100px;
  margin: 0 auto;
  /* 底部留出 FAB 的空间，避免最后一项被压住 */
  padding: 0 16px 96px;
}

.home-hero {
  padding: 24px 0 20px;
}
.home-hero h1 {
  margin-bottom: 8px;
}

.home-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-bottom: 24px;
}
.home-filters__search {
  flex: 1 1 260px;
  max-width: 420px;
}

.home-section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 0 4px 8px;
}

/* 房间列表：半透明 surface 容器，既保证文字对比度又留住背景氛围 */
.home-house-list {
  background: rgba(var(--v-theme-surface), 0.92);
  backdrop-filter: blur(18px);
}
.home-house {
  cursor: pointer;
}

.home-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 56px 16px;
  text-align: center;
  color: rgb(var(--v-theme-on-surface-variant));
}

.home-fab {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 5;
}
</style>
