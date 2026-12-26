<template>
  <section class="pane pane-player">
    <div
      class="pane__body now-playing"
      :class="{ 'now-playing--lyrics': openLyrics }"
    >
      <!-- 氛围背景：展开歌词时，封面扩散成一层模糊底铺在信息栏后面。
           注意力此时该让给歌词，封面从"主体"退成"氛围"，但曲子的色彩记忆还在。
           用 background-image 而不是再加个 <v-img>，省一层 DOM 和一次懒加载。 -->
      <div
        v-if="music.pictureUrl"
        class="np-ambient"
        aria-hidden="true"
        :style="{ backgroundImage: `url(${music.pictureUrl})` }"
      />
      <div class="np-cover" :class="{ 'np-cover--playing': albumRotate }">
        <v-img :src="music.pictureUrl || logo" cover class="np-cover__img" />
      </div>

      <div class="np-meta">
        <h2 class="text-h4 np-meta__title">{{ music?.name || '暂无播放' }}</h2>
        <p class="text-body-1 on-surface-variant">{{ music?.artist || '—' }}</p>
        <p v-if="music.album" class="text-body-2 on-surface-variant np-meta__album">
          《{{ music.album.name }}》
        </p>
      </div>

      <div class="np-progress">
        <v-progress-linear :model-value="progress" color="primary" height="6" rounded />
        <div class="text-caption on-surface-variant text-right mt-1">{{ playerTime }}</div>
      </div>

      <div class="np-actions">
        <v-btn color="primary" variant="tonal" prepend-icon="mdi-skip-next" @click="emit('skip')">
          投票切歌
        </v-btn>
        <v-btn
          :color="openLyrics ? 'primary' : undefined"
          :variant="openLyrics ? 'tonal' : 'text'"
          :prepend-icon="openLyrics ? 'mdi-chevron-up' : 'mdi-chevron-down'"
          @click="openLyrics = !openLyrics"
        >
          歌词
        </v-btn>
      </div>

      <!-- 未展开歌词时顺带显示当前唱到哪一句。
           外层负责 grid 过渡，文字放内层才能被压到 0 高度。 -->
      <div class="np-lyric" :class="{ 'np-lyric--collapsed': openLyrics }">
        <p class="np-lyric__text text-body-1">{{ lyric || '—' }}</p>
      </div>

      <div class="np-volume">
        <v-icon color="primary">mdi-volume-high</v-icon>
        <v-slider
          v-model="volume"
          class="md3-slider"
          color="primary"
          min="0"
          max="100"
          hide-details
        />
      </div>

      <div class="np-lyrics" :class="{ 'np-lyrics--open': openLyrics }">
        <div class="np-lyrics__body">
          <Lyrics :lyrics="lyrics" :current-time="currentTime" />
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import Lyrics from '@/components/Lyrics.vue'
import { usePlayerStore } from '@/stores/player'
import logo from '@/assets/images/logo.png'

defineProps<{ currentTime: number; albumRotate: boolean }>()
const emit = defineEmits<{ skip: [] }>()
const openLyrics = ref(false)
const player = usePlayerStore()
const { music, lyric, lyrics, progress, time: playerTime } = storeToRefs(player)
const volume = computed({
  get: () => player.volume,
  set: (value: number) => player.setLocalVolume(value),
})
</script>

<style scoped>
/* 播放窗格作为容器查询的参照。量的是"窗格可用高度"，而不是视口高度——
   窄屏还要减掉底部导航和 mini player，同样的视口高度下可用空间差 144px，
   按视口判断会得出错误结论（见 .now-playing 的矮屏档）。 */
.pane-player {
  container-type: size;
  container-name: player;
}

.pane__body {
  flex: 1 1 auto;
  min-height: 0;
}

/* ==========================================================================
   窗格一：正在播放
   ========================================================================== */
.now-playing {
  /* 展开歌词时这块地方要留给歌词，所以固定块得按可用高度自己让位。
     下面这组是唯一的调节旋钮：三档（默认 / 矮屏 / 极矮）只改变量值，规则体共用。
     封面尺寸刻意不走变量 —— 见 .np-cover 的说明。 */
  --np-gap: 16px;
  --np-pad-y: 24px;
  --np-pad-x: 20px;
  --np-pad-b: 32px;
  --np-title: var(--v-type-headline-medium-size);
  --np-line-pad: 12px;
  --np-album: block;

  display: flex;
  flex-direction: column;
  gap: var(--np-gap);
  padding: var(--np-pad-y) var(--np-pad-x) var(--np-pad-b);
  /* 氛围背景的定位上下文 */
  position: relative;

  /* 一屏之内没有"第二屏"内容，超出部分只有背景 —— 所以这里不该有滚动条。
     空间不够靠下面两档收缩解决，不靠滚。 */
  overflow: hidden;

  /* ↓↓↓ 展开歌词时的信息栏氛围背景，观感微调就改这三个值 ↓↓↓ */
  /* 模糊度：越大越"化开"，太小会看出原图轮廓而干扰文字 */
  --np-ambient-blur: 20px;
  /* 蒙版不透明度：越大文字越清楚、氛围越弱。低于 ~0.7 就要重新检查对比度 */
  --np-ambient-scrim: 0.72;
  /* 扩散幅度：展开时背景的缩放倍率，营造"从封面扩散开"的感觉 */
  --np-ambient-spread: 1.5;
}

/* 氛围层：默认完全透明，展开歌词时淡入。
   刻意不用 backdrop-filter —— .pane 上已经有一层 blur(18px)，
   再嵌一层模糊要重算整条祖先链，切歌/滚动时容易掉帧；
   改为"预先模糊好的图 + 半透明 surface 叠加"，观感几乎一致但便宜得多。 */
.np-ambient {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
  background-size: cover;
  background-position: center;
  filter: blur(var(--np-ambient-blur)) saturate(1.4);
  /* 放大一点，避免模糊后四周出现透明羽化边 */
  transform: scale(1.15);
  transition:
    opacity 0.45s cubic-bezier(0.2, 0, 0, 1),
    transform 0.6s cubic-bezier(0.2, 0, 0, 1);
}
.now-playing--lyrics .np-ambient {
  opacity: 1;
  transform: scale(calc(1.15 * var(--np-ambient-spread)));
}
/* 可读性蒙版：压在氛围层之上、内容之下。用 surface 色而非纯黑/纯白，
   这样浅色主题下也是同一套逻辑，不用写两遍。 */
.np-ambient::after {
  content: '';
  position: absolute;
  inset: 0;
  background: rgba(var(--v-theme-surface), var(--np-ambient-scrim));
}

/* 内容统一抬到氛围层之上（氛围层是 absolute，否则会盖住后面的兄弟节点） */
.now-playing > *:not(.np-ambient) {
  position: relative;
  z-index: 1;
}

/* 封面：MD3 用大圆角承载媒体，而不是 MD2 的圆盘/拟物 */
.np-cover {
  /* 用 width:100% + max-width 而不是 min(100%, Npx)：max-width 是普通长度，
     过渡时能可靠插值；min() 的插值各家实现不一致，容易出现"卡一下再跳"。
     这里的 max-width 一律写具体长度、不经 var() 中转 —— 变量虽然也能解析出长度，
     但收起/展开时要靠 max-width 过渡来推平，"值从变量来"会多一层解析时机，
     实测收起时封面会直接跳到终值而不是滑过去。各档位的值写在下面的 @container 里。 */
  width: 100%;
  max-width: 260px;
  aspect-ratio: 1;
  margin: 0 auto;
  overflow: hidden;
  border-radius: var(--v-shape-xl);
  /* 不参与 flex 压缩。主轴上它的尺寸本该由 aspect-ratio 从宽度推出，
     但空间不够时 flex 会直接把高度压扁（宽度不变），封面就成了长方形。 */
  flex: none;
  transition:
    max-width 0.38s cubic-bezier(0.2, 0, 0, 1),
    box-shadow 0.3s cubic-bezier(0.2, 0, 0, 1),
    transform 0.3s cubic-bezier(0.2, 0, 0, 1);
}
/* 播放中：抬升一档（tonal elevation），作为"正在播放"的非颜色提示 */
.np-cover--playing {
  transform: translateY(-2px);
  box-shadow:
    0 1px 3px 0 rgba(var(--v-shadow-color), var(--v-shadow-key-opacity, 0.3)),
    0 4px 8px 3px rgba(var(--v-shadow-color), var(--v-shadow-ambient-opacity, 0.15));
}
.np-cover__img {
  width: 100%;
  height: 100%;
}

.np-meta {
  text-align: center;
}
.np-meta__title {
  margin-bottom: 4px;
  overflow-wrap: anywhere;
  /* 字号按档位缩小；行高必须一起覆盖，否则只缩字号、省不下高度 */
  font-size: var(--np-title);
  line-height: 1.25;
  /* 最多两行：这块高度是按"给歌词让位"算过的，不能被超长歌名无限撑高 */
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
/* 专辑名是这一屏里最次要的信息，空间不够时它先走 */
.np-meta__album {
  display: var(--np-album);
}

.np-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

/* 当前唱到的那句：用主色标出，替代原来挤在芯片旁的灰字 */
/* 当前唱到的那一句：展开歌词时平滑收起。
   用 grid-template-rows 的 1fr→0fr 做过渡，而不是 max-height——
   实测在 Firefox 里 max-height 的过渡会卡在起始值（取消 transition 立刻正常），
   而 grid-template-rows 是目前唯一能可靠"过渡到内容高度"的做法。 */
.np-lyric {
  display: grid;
  grid-template-rows: 1fr;
  overflow: hidden;
  transition:
    grid-template-rows 0.38s cubic-bezier(0.2, 0, 0, 1),
    opacity 0.25s cubic-bezier(0.2, 0, 0, 1);
}
.np-lyric--collapsed {
  grid-template-rows: 0fr;
  opacity: 0;
}
.np-lyric__text {
  min-height: 0;
  overflow: hidden;
  padding: var(--np-line-pad) 0;
  text-align: center;
  color: rgb(var(--v-theme-primary));
  overflow-wrap: anywhere;
}

.np-volume {
  display: flex;
  align-items: center;
  gap: 12px;
}
.np-volume .v-slider {
  flex: 1 1 auto;
}

/* 歌词区：收起时为 0 高度，展开时吃掉窗格剩余空间。
   高度全程由 flex-grow 过渡驱动，flex-basis 恒为 0。
   原来收起态写的是 flex: 0 0 auto —— basis:auto 取的是「内容高度」，
   而收起动画刚开始那一帧，歌词内容还停在最大高度，
   于是这一格会突然要占上千像素、把封面等兄弟一起压扁，
   看起来就是封面"跳"了一下（展开方向没有这个问题，所以只有收起时看得见）。 */
.np-lyrics {
  display: flex;
  flex: 0 1 0;
  min-height: 0;
  overflow: hidden;
  opacity: 0;
  transition:
    flex-grow 0.38s cubic-bezier(0.2, 0, 0, 1),
    opacity 0.3s cubic-bezier(0.2, 0, 0, 1);
}
.np-lyrics--open {
  /* basis 保持 0：用 auto 会退回按内容高度算，把外层窗格撑高、
     平白多出一条竖向滚动条（歌词有几行就有多高）。
     这样滚动只发生在歌词内部，外层窗格不需要滚动条。 */
  flex-grow: 1;
  /* 下限约三行。分档收缩已经能保证正常情况下有这么多，
     这条只是兜底：宁可底下被裁一点，也不要被压成 0 高度、一行都看不见。 */
  min-height: 96px;
  opacity: 1;
}
.np-lyrics__body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  /* 歌词最多占这么高，再多就在 Lyrics 组件内部滚动 */
  max-height: 42vh;
  overflow: hidden;
}
.np-lyrics__body > * {
  flex: 1 1 auto;
  min-height: 0;
}
/* 展开歌词时封面收缩。max-width 一旦变化，封面高度跟着 aspect-ratio 变，
   下方内容被顺势顶上去 —— 这就是那段"滑上去"的观感，不需要 JS 参与。 */
.now-playing--lyrics .np-cover {
  max-width: 150px;
}

/* ---- 窗格不够高时，固定块按档位收缩，把高度让给歌词 --------------------------
   为什么必须收缩：收起歌词时整块内容本来就只有一屏（封面 260 + 信息 + 进度 +
   按钮 + 音量 + 间距 ≈ 520px），展开歌词等于要在同一个盒子里再塞进一个滚动区。
   实测 iPhone SE（375×667，单窗格布局）的播放窗格可用高只有 ~460px：
   固定块原封不动就要 ~460px，歌词区被挤到 0 —— 一行都看不到，正是这个原因。

   阈值用 container query 而不是 @media：判断的是窗格自己有多高。
   同一个视口高度下，窄屏要再减掉底部导航(80)和 mini player(64)，
   按视口判断会把"其实已经很挤"的情况误判成宽裕。

   两档的取值是"够用"而非"好看"：极矮档下固定块合计约 320px，
   还能给歌词留下 4 行左右。 */
@container player (max-height: 680px) {
  .now-playing {
    --np-gap: 12px;
    --np-pad-y: 16px;
    --np-pad-b: 20px;
    --np-title: var(--v-type-headline-small-size);
    --np-line-pad: 8px;
    --np-album: none;
  }
  .np-cover {
    max-width: 200px;
  }
  .now-playing--lyrics .np-cover {
    max-width: 120px;
  }
}
@container player (max-height: 520px) {
  .now-playing {
    --np-gap: 8px;
    --np-pad-y: 12px;
    --np-pad-x: 16px;
    --np-pad-b: 12px;
    --np-title: var(--v-type-title-large-size);
  }
  .np-cover {
    max-width: 160px;
  }
  .now-playing--lyrics .np-cover {
    max-width: 88px;
  }
}
</style>
