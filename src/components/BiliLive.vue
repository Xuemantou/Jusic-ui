<template>
  <div class="bili-live">
    <p class="text-subtitle-2 on-surface-variant mb-2">B站直播弹幕点歌</p>
    <p class="text-body-2 on-surface-variant mb-3">
      连接后观众发弹幕即可点歌。配置保存在房间里，刷新页面或换设备都会保留。
    </p>

    <v-text-field
      v-model="roomId"
      label="直播间房间号或链接"
      variant="outlined"
      density="comfortable"
      hide-details
      class="mb-3"
    />
    <v-text-field
      v-model.number="switchLimit"
      label="超过多少人投票切歌"
      type="number"
      variant="outlined"
      density="comfortable"
      hide-details
      hint="按不同观众算，同一个人重复发只算一票"
      persistent-hint
      class="mb-4"
    />
    <v-switch
      v-model="autoConnect"
      label="打开房间时自动连接"
      color="primary"
      hide-details
      density="compact"
      class="mb-2"
    />

    <v-btn
      :color="connected ? 'error' : 'primary'"
      variant="flat"
      block
      :loading="busy"
      @click="connected ? disconnect() : connectByUser(adminPwd)"
    >
      {{ connected ? '断开连接' : '连接直播间' }}
    </v-btn>

    <div class="text-caption mt-3">
      <span :class="connected ? 'text-success' : 'text-medium-emphasis'">
        {{ connected ? '● 已连接' : '○ 未连接' }}
      </span>
      <span class="on-surface-variant">
        · 已收到 {{ danmakuCount }} 条弹幕<template v-if="lastDanmaku"> · 最近：{{ lastDanmaku }}</template>
      </span>
    </div>
    <div v-if="leaseHolder && !isHolder" class="text-caption text-warning mt-1">
      已有其他窗口在连接该直播间，断开后才能在这里接管
    </div>

    <div class="text-caption on-surface-variant mt-4">
      <div>1. 弹幕发送「点歌 歌曲名」即可点歌（默认网易云）</div>
      <div>2. 弹幕发送「点歌qq 歌曲名」切换到 QQ 曲源</div>
      <div>3. 弹幕发送「切歌」或「投票切歌」发起投票切歌</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useBiliLive } from '@/composables/useBiliLive'

// 保存配置要房间管理员密码，面板已经鉴权过了，直接传进来
defineProps<{ adminPwd: string }>()

const {
  roomId,
  switchLimit,
  autoConnect,
  connected,
  danmakuCount,
  lastDanmaku,
  leaseHolder,
  isHolder,
  busy,
  loadConfig,
  connectByUser,
  disconnect,
} = useBiliLive()

// 每次打开面板都拉一次最新配置，别的窗口改了能立刻看到
onMounted(loadConfig)
</script>
