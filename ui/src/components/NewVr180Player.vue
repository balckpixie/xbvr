<template>
  <div
    ref="playerContainer"
    class="new-vr-player-root"
    :class="{ 'is-fullscreen': isFullscreen }"
    @mousemove="onUserActivity"
    @mouseleave="onContainerMouseLeave"
    @keydown.space.prevent="togglePlay"
    tabindex="0"
  >
    <!-- 動画本体 (VRモード時は不可視テクスチャ元 / 2Dモード時は直接表示) -->
    <video
      ref="vrVideo"
      class="vr-video-el"
      :class="{ 'is-flat-visible': viewMode === 'flat' }"
      crossorigin="anonymous"
      playsinline
      :muted="isMuted"
      @loadedmetadata="onVideoLoadedMetadata"
      @timeupdate="onVideoTimeUpdate"
      @play="isPaused = false"
      @pause="isPaused = true"
      @waiting="isBuffering = true"
      @playing="isBuffering = false"
      @canplay="isBuffering = false"
      @ended="$emit('ended')"
    ></video>

    <!-- Three.js 描画キャンバス -->
    <canvas
      v-show="viewMode === 'vr'"
      ref="vrCanvas"
      class="vr-canvas-el"
      @pointerdown="onCanvasPointerDown"
      @pointerup="onCanvasPointerUp"
      @wheel.prevent="onCanvasWheel"
    ></canvas>

    <!-- ダブルアングル分割線 (ドラッグで比率変更可能) -->
    <div
      v-if="viewMode === 'vr' && doubleAngle"
      class="double-angle-divider"
      :style="{ left: `${doubleAngleLeftRatio}%` }"
      title="ドラッグして左右比率を変更"
      @pointerdown.stop="startDividerDrag"
    ></div>

    <!-- 左上: 追従ステータス & 診断 HUD (FR-16 / FR-17) -->
    <div
      v-if="viewMode === 'vr'"
      class="status-hud"
      @mousedown.stop
      @pointerdown.stop
      @click.stop
    >
      <div
        v-for="paneKey in activePaneKeys"
        :key="`status-${paneKey}`"
        class="status-pill"
        :class="[
          `is-${paneState[paneKey].toLowerCase()}`,
          { 'is-selected': doubleAngle && selectedPane === paneKey }
        ]"
        @click="selectedPane = paneKey"
      >
        <span class="status-dot"></span>
        <span v-if="doubleAngle" class="status-pane-tag">{{ paneKey === 'left' ? 'L' : 'R' }}</span>
        <span class="status-mode">{{ modeLabel(paneConfigs[paneKey].targetType) }}</span>
        <span class="status-state-text">{{ stateLabel(paneState[paneKey]) }}</span>
        <span v-if="paneConfigs[paneKey].enabled" class="status-ratio">
          {{ Math.round(paneConfigs[paneKey].targetRatio * 100) }}%
        </span>
        <span
          v-if="paneClamped[paneKey]"
          class="status-warn"
          title="投影境界付近のため一部クランプ中"
        >⚠境界</span>
        <button
          v-if="paneState[paneKey] === 'MANUAL_VIEW'"
          type="button"
          class="status-resume-btn"
          @click.stop="resumeTrackingFromManual(paneKey)"
        >追従へ戻る</button>
      </div>

      <!-- 性能診断チップ (FR-17) -->
      <div v-if="showDiagnostics" class="diag-pill">
        <span>AI {{ engineMetrics.pipelineFps }}fps</span>
        <span>Det {{ engineMetrics.detectMs }}ms</span>
        <span>Part {{ engineMetrics.partMs }}ms</span>
        <span>Trk {{ engineMetrics.trackCount }}</span>
        <span>{{ engineMetrics.provider.toUpperCase() }}</span>
      </div>
    </div>

    <!-- 右上: 人物ロックバー (検出トラック顔 + 登録出演者) -->
    <div
      v-if="viewMode === 'vr' && (liveTrackThumbs.length >= 1 || castActors.length > 1)"
      class="person-lock-bar"
      @mousedown.stop
      @pointerdown.stop
      @wheel.stop
    >
      <template v-if="liveTrackThumbs.length >= 1">
        <span class="person-lock-label">検出</span>
        <div
          v-for="opt in liveTrackThumbs"
          :key="`trk-${opt.trackId}`"
          class="person-lock-item"
        >
          <button
            type="button"
            class="person-lock-btn"
            :class="{
              'is-active': opt.isLocked,
              'is-cast-match': opt.isCastMatched
            }"
            @mouseenter="showPersonPreview($event, opt.dataUrl, formatTrackPreviewLabel(opt))"
            @mouseleave="personPreview = null"
            @click.stop="selectDetectedTrack(opt)"
          >
            <img :src="opt.dataUrl" :alt="`Track ${opt.trackId}`" />
          </button>
          <span
            v-if="currentPaneLockedCastId !== null"
            class="person-lock-sim"
            :class="{ 'is-match': opt.isCastMatched }"
          >
            {{ opt.similarity != null ? `${Math.round(opt.similarity * 100)}%` : '--%' }}
          </span>
        </div>
      </template>

      <template v-if="castActors.length > 1">
        <span v-if="liveTrackThumbs.length >= 1" class="person-lock-sep"></span>
        <span class="person-lock-label">出演</span>
        <button
          v-for="ca in castActors"
          :key="`cast-${ca.id}`"
          type="button"
          class="person-lock-btn is-cast"
          :class="{
            'is-active': currentPaneLockedCastId === ca.id,
            'is-loading': castLockLoading && currentPaneLockedCastId === ca.id
          }"
          @mouseenter="showPersonPreview($event, formatCastImageURL(ca.face_image_url || ca.image_url), ca.name)"
          @mouseleave="personPreview = null"
          @click.stop="selectCastActor(ca)"
        >
          <img
            :src="formatCastImageURL(ca.face_image_url || ca.image_url)"
            :alt="ca.name"
            @error="$event.target.src = '/ui/images/blank_female_profile.png'"
          />
        </button>
      </template>

      <button
        v-if="paneState[selectedPane] !== 'UNSELECTED'"
        type="button"
        class="person-lock-clear"
        title="追従対象を解除"
        @click.stop="clearPaneTarget(selectedPane)"
      >×</button>
    </div>

    <!-- ホバー拡大プレビュー -->
    <div
      v-if="personPreview"
      class="person-lock-preview"
      :style="{ left: `${personPreview.left}px`, top: `${personPreview.top}px` }"
    >
      <img
        :src="personPreview.src"
        :alt="personPreview.label"
        @error="$event.target.src = '/ui/images/blank_female_profile.png'"
      />
      <div class="person-lock-preview-label">{{ personPreview.label }}</div>
    </div>

    <!-- クリック選択で複数Boxが重なった場合の候補ピッカー (仕様 5.1) -->
    <div
      v-if="clickCandidates.length > 1"
      class="click-candidate-menu"
      :style="{ left: `${clickCandidatePos.left}px`, top: `${clickCandidatePos.top}px` }"
      @mousedown.stop
      @pointerdown.stop
      @click.stop
    >
      <div class="click-candidate-title">追従対象を選択</div>
      <button
        v-for="cand in clickCandidates"
        :key="`cc-${cand.id}`"
        type="button"
        class="click-candidate-btn"
        @click="confirmClickCandidate(cand)"
      >
        Track #{{ cand.id }} (信頼度 {{ Math.round(cand.score * 100) }}%)
      </button>
      <button type="button" class="click-candidate-cancel" @click="clickCandidates = []">閉じる</button>
    </div>

    <!-- 右サイドドック: 8 追従対象切替 + チューニング HUD トグル -->
    <div
      v-if="viewMode === 'vr'"
      class="mode-dock"
      :class="{ 'is-visible': showControls || isZoomTuningOpen }"
      @mousedown.stop
      @pointerdown.stop
      @wheel.stop
    >
      <div v-if="doubleAngle" class="dock-pane-switch">
        <button
          type="button"
          class="dock-pane-btn"
          :class="{ 'is-active': selectedPane === 'left' }"
          @click="selectedPane = 'left'"
        >L</button>
        <button
          type="button"
          class="dock-pane-btn"
          :class="{ 'is-active': selectedPane === 'right' }"
          @click="selectedPane = 'right'"
        >R</button>
      </div>

      <button
        v-for="m in trackingModes"
        :key="m.id"
        type="button"
        class="dock-mode-btn"
        :class="{ 'is-active': paneConfigs[selectedPane].enabled && paneConfigs[selectedPane].targetType === m.id }"
        :title="`${m.label}追従`"
        @click="toggleTrackingMode(m.id)"
      >
        <span class="dock-mode-short">{{ m.short }}</span>
      </button>

      <div class="dock-sep"></div>

      <button
        type="button"
        class="dock-mode-btn"
        :class="{ 'is-active': isZoomTuningOpen }"
        title="ズーム・追従チューニングHUD"
        @click="isZoomTuningOpen = !isZoomTuningOpen"
      >
        <b-icon pack="mdi" icon="tune" size="is-small" />
      </button>
      <button
        type="button"
        class="dock-mode-btn"
        :class="{ 'is-active': showDiagnostics }"
        title="推論性能診断表示 (FPS/推論時間)"
        @click="showDiagnostics = !showDiagnostics"
      >
        <b-icon pack="mdi" icon="speedometer" size="is-small" />
      </button>
    </div>

    <!-- 拡大縮小率・追従チューニング HUD -->
    <div
      v-if="viewMode === 'vr' && isZoomTuningOpen"
      class="zoom-tuning-hud"
      @mousedown.stop
      @pointerdown.stop
      @wheel.stop
    >
      <div class="tuning-header">
        <span>追従・ズーム設定 ({{ selectedPane === 'left' ? 'L' : 'R' }}: {{ modeLabel(paneConfigs[selectedPane].targetType) }})</span>
        <button type="button" class="tuning-close" @click="isZoomTuningOpen = false">×</button>
      </div>

      <div class="tuning-row">
        <label>目標サイズ率 ({{ Math.round(paneConfigs[selectedPane].targetRatio * 100) }}%)</label>
        <input
          type="range"
          min="0.18"
          max="0.92"
          step="0.02"
          :value="paneConfigs[selectedPane].targetRatio"
          @input="onPartRatioInput(Number($event.target.value))"
        />
      </div>

      <div class="tuning-row">
        <label>最小 FOV ({{ minFov }}°)</label>
        <input type="range" min="15" max="60" step="1" v-model.number="minFov" @change="applyTuningToControllers" />
      </div>

      <div class="tuning-row">
        <label>最大 FOV ({{ maxFov }}°)</label>
        <input type="range" min="65" max="120" step="1" v-model.number="maxFov" @change="applyTuningToControllers" />
      </div>

      <div class="tuning-row">
        <label>パン平滑化 ({{ dirSmooth.toFixed(2) }})</label>
        <input type="range" min="0.04" max="0.35" step="0.01" v-model.number="dirSmooth" @change="applyTuningToControllers" />
      </div>

      <div class="tuning-row">
        <label>ズーム平滑化 ({{ fovSmooth.toFixed(2) }})</label>
        <input type="range" min="0.04" max="0.30" step="0.01" v-model.number="fovSmooth" @change="applyTuningToControllers" />
      </div>

      <div class="tuning-row">
        <label>検出間隔 ({{ detectIntervalMs }}ms)</label>
        <input type="range" min="120" max="600" step="20" v-model.number="detectIntervalMs" @change="applyTuningToControllers" />
      </div>

      <div class="tuning-row">
        <label>カップ補正</label>
        <select v-model="cupSizeOverride" class="tuning-select">
          <option value="">自動 ({{ actorCupSize || '標準' }})</option>
          <option v-for="c in ['A','B','C','D','E','F','G','H','I','J','K']" :key="c" :value="c">{{ c }} カップ</option>
        </select>
      </div>

      <div class="tuning-actions">
        <button type="button" class="tuning-reset-btn" @click="resetPartRatios">デフォルトに戻す</button>
      </div>
    </div>

    <!-- 下部プレイヤーコントロール -->
    <div
      class="controls-bar"
      :class="{ 'is-visible': showControls || isPaused }"
      @mousedown.stop
      @pointerdown.stop
      @wheel.stop
    >
      <!-- シークバー + スプライトサムネイルプレビュー -->
      <div
        class="seek-bar-wrap"
        @mousemove="onSeekHover"
        @mouseleave="hoverThumbVisible = false"
      >
        <div
          v-if="hoverThumbVisible && spriteConfig"
          class="seek-thumb-preview"
          :style="hoverThumbStyle"
        >
          <div class="seek-thumb-time">{{ formatTime(hoverTime) }}</div>
        </div>
        <input
          type="range"
          class="seek-bar"
          min="0"
          :max="duration || 0"
          step="0.1"
          :value="currentTime"
          @input="onSeekInput"
          @change="onSeekCommit"
        />
      </div>

      <div class="controls-row">
        <div class="controls-left">
          <button type="button" class="ctrl-btn" @click="togglePlay" :title="isPaused ? '再生' : '一時停止'">
            <b-icon pack="mdi" :icon="isPaused ? 'play' : 'pause'" size="is-small" />
          </button>
          <button type="button" class="ctrl-btn" @click="seekRelative(-10)" title="10秒戻す">-10s</button>
          <button type="button" class="ctrl-btn" @click="seekRelative(10)" title="10秒進める">+10s</button>
          <button type="button" class="ctrl-btn" @click="toggleMute" :title="isMuted ? 'ミュート解除' : 'ミュート'">
            <b-icon pack="mdi" :icon="isMuted ? 'volume-off' : 'volume-high'" size="is-small" />
          </button>
          <input
            type="range"
            class="vol-slider"
            min="0"
            max="1"
            step="0.05"
            :value="isMuted ? 0 : currentVolume"
            @input="onVolumeInput"
          />
          <span class="time-text">{{ formatTime(currentTime) }} / {{ formatTime(duration) }}</span>
        </div>

        <div class="controls-right">
          <button type="button" class="ctrl-btn" @click="cyclePlaybackRate" title="再生速度">
            {{ playbackRate }}x
          </button>
          <button
            v-if="viewMode === 'vr'"
            type="button"
            class="ctrl-btn"
            @click="resetCameraView"
            title="視点リセット"
          >中央</button>
          <button
            v-if="viewMode === 'vr'"
            type="button"
            class="ctrl-btn"
            :class="{ 'is-active': vrProjectionMode === 'fisheye190' }"
            @click="toggleVrProjectionMode"
            title="VR180 / 190°魚眼 切替"
          >{{ vrProjectionMode === 'fisheye190' ? 'F190' : '180' }}</button>
          <button
            type="button"
            class="ctrl-btn"
            :class="{ 'is-active': viewMode === 'flat' }"
            @click="toggleViewMode"
            title="VR / 2D 切替"
          >{{ viewMode === 'vr' ? 'VR' : '2D' }}</button>
          <button type="button" class="ctrl-btn" @click="toggleFullscreen" title="フルスクリーン">
            <b-icon pack="mdi" :icon="isFullscreen ? 'fullscreen-exit' : 'fullscreen'" size="is-small" />
          </button>
        </div>
      </div>
    </div>

    <!-- バッファリング表示 -->
    <div v-if="isBuffering" class="loading-overlay">
      <div class="spinner"></div>
    </div>
  </div>
</template>

<script>
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'
import { calculateTileHeight, parseThumbnailParams } from '@/utils/thumbnailSprite'
import {
  extractFaceRecEmbeddingFromImage,
  getCachedActorFaceEmbeddings,
  setCachedActorFaceEmbeddings
} from '@/utils/faceRecognizer'
import { NewPlayerTrackingEngine } from '@/utils/newplayer/trackingEngine'
import { TRACK_STATE } from '@/utils/newplayer/targetManager'
import { raycastClickToLeftEyeImage } from '@/utils/newplayer/projectionMapper'

const PART_RATIOS_KEY = 'xbvr_newplayer_part_ratios_v1'
const TUNING_KEY = 'xbvr_newplayer_tuning_v1'

const DEFAULT_PART_RATIOS = {
  face: 0.48,
  mouth: 0.34,
  bust: 0.45,
  vzone: 0.45,
  torso: 0.65,
  busttop: 0.62,
  upper: 0.72,
  body: 0.85
}

const TRACKING_MODES = [
  { id: 'face', label: '顔', short: '顔' },
  { id: 'mouth', label: '口', short: '口' },
  { id: 'bust', label: 'バスト', short: '胸' },
  { id: 'vzone', label: 'Vゾーン', short: 'V' },
  { id: 'torso', label: 'トルソー', short: '胴' },
  { id: 'busttop', label: 'バストトップ', short: 'BT' },
  { id: 'upper', label: '上半身', short: '上' },
  { id: 'body', label: '全身', short: '全' }
]

function loadSavedRatios () {
  try {
    const raw = localStorage.getItem(PART_RATIOS_KEY)
    if (!raw) return { ...DEFAULT_PART_RATIOS }
    return { ...DEFAULT_PART_RATIOS, ...JSON.parse(raw) }
  } catch (e) {
    return { ...DEFAULT_PART_RATIOS }
  }
}

function loadSavedTuning () {
  const defaults = { minFov: 24, maxFov: 105, dirSmooth: 0.14, fovSmooth: 0.10, detectIntervalMs: 260 }
  try {
    const raw = localStorage.getItem(TUNING_KEY)
    if (!raw) return defaults
    return { ...defaults, ...JSON.parse(raw) }
  } catch (e) {
    return defaults
  }
}

export default {
  name: 'NewVr180Player',
  props: {
    file: { type: Object, default: null },
    disableAutoplay: { type: Boolean, default: false },
    doubleAngle: { type: Boolean, default: false },
    doubleAngleLeftRatio: { type: Number, default: 30 },
    actorCupSize: { type: String, default: '' },
    castActors: { type: Array, default: () => [] }
  },
  data () {
    const savedRatios = loadSavedRatios()
    const savedTuning = loadSavedTuning()
    return {
      trackingModes: TRACKING_MODES,
      viewMode: 'vr',
      vrProjectionMode: '180_sbs',
      isPaused: true,
      isMuted: true,
      currentVolume: 1.0,
      isBuffering: false,
      isFullscreen: false,
      currentTime: 0,
      duration: 0,
      playbackRate: 1.0,
      showControls: true,
      controlsTimer: null,

      // サムネイルスプライト
      spriteConfig: null,
      hoverThumbVisible: false,
      hoverTime: 0,
      hoverThumbLeft: 0,
      hoverThumbBgPos: '0px 0px',

      // ペイン設定 (ダブルアングル対応)
      selectedPane: 'left',
      partRatios: savedRatios,
      paneConfigs: {
        left: { enabled: false, targetType: 'face', targetRatio: savedRatios.face },
        right: { enabled: false, targetType: 'upper', targetRatio: savedRatios.upper }
      },
      paneState: {
        left: TRACK_STATE.UNSELECTED,
        right: TRACK_STATE.UNSELECTED
      },
      paneClamped: {
        left: false,
        right: false
      },

      // チューニング HUD & 診断
      isZoomTuningOpen: false,
      showDiagnostics: true,
      minFov: savedTuning.minFov,
      maxFov: savedTuning.maxFov,
      dirSmooth: savedTuning.dirSmooth,
      fovSmooth: savedTuning.fovSmooth,
      detectIntervalMs: savedTuning.detectIntervalMs,
      cupSizeOverride: '',
      engineMetrics: {
        detectMs: 0,
        partMs: 0,
        pipelineFps: 0,
        trackCount: 0,
        provider: 'wasm'
      },

      // 人物ロック UI & クリック候補
      liveTrackThumbs: [],
      castLockLoading: false,
      personPreview: null,
      clickCandidates: [],
      clickCandidatePos: { left: 20, top: 20 },

      // ポインタ操作
      pointerDownPos: null,
      pointerDownPane: 'left',
      dividerDragging: false
    }
  },
  computed: {
    activePaneKeys () {
      return this.doubleAngle ? ['left', 'right'] : ['left']
    },
    resolvedCupSize () {
      return this.cupSizeOverride || this.actorCupSize || ''
    },
    currentPaneLockedCastId () {
      if (!this.engine) return null
      const p = this.engine.getPane(this.selectedPane)
      return p ? p.targetManager.lockedCastActorId : null
    },
    hoverThumbStyle () {
      if (!this.spriteConfig) return {}
      return {
        left: `${this.hoverThumbLeft}px`,
        width: `${this.spriteConfig.width}px`,
        height: `${this.spriteConfig.height}px`,
        backgroundImage: `url(${this.spriteConfig.url})`,
        backgroundPosition: this.hoverThumbBgPos,
        backgroundRepeat: 'no-repeat'
      }
    }
  },
  watch: {
    file: {
      immediate: false,
      handler (newFile) {
        this.loadVideoFile(newFile)
      }
    },
    doubleAngle () {
      this.$nextTick(() => this.handleResize())
    },
    doubleAngleLeftRatio () {
      this.$nextTick(() => this.handleResize())
    }
  },
  mounted () {
    this.engine = new NewPlayerTrackingEngine()
    this.applyTuningToControllers()
    this.initThree()
    if (this.file) {
      this.loadVideoFile(this.file)
    }
    window.addEventListener('resize', this.handleResize)
    document.addEventListener('fullscreenchange', this.onFullscreenChange)
    this.startRenderLoop()
  },
  beforeDestroy () {
    this._destroyed = true
    window.removeEventListener('resize', this.handleResize)
    document.removeEventListener('fullscreenchange', this.onFullscreenChange)
    if (this.rafId) cancelAnimationFrame(this.rafId)
    if (this.controlsTimer) clearTimeout(this.controlsTimer)
    if (this.engine) {
      this.engine.dispose()
      this.engine = null
    }
    this.disposeThree()
  },
  methods: {
    modeLabel (id) {
      const m = TRACKING_MODES.find(x => x.id === id)
      return m ? m.label : id
    },
    stateLabel (st) {
      const map = {
        UNSELECTED: '待機',
        TRACKING: '追従中',
        RECONFIRMING: '確認中',
        LOST: '見失い',
        MANUAL_VIEW: '手動'
      }
      return map[st] || st
    },
    formatTime (sec) {
      const s = Math.max(0, Math.floor(sec || 0))
      const m = Math.floor(s / 60)
      const r = s % 60
      return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    },
    formatCastImageURL (u, size = '200,fit') {
      if (!u) return '/ui/images/blank_female_profile.png'
      if (u.startsWith('http://') || u.startsWith('https://')) {
        return `/img/${size}/${u.replace('://', ':/')}`
      }
      if (u.startsWith('//')) {
        return `/img/${size}/https:/${u.slice(2)}`
      }
      return u
    },
    formatTrackPreviewLabel (opt) {
      if (this.currentPaneLockedCastId !== null) {
        const status = opt.isCastMatched ? '一致' : '候補'
        if (opt.similarity != null) {
          const emaPct = Math.round(opt.similarity * 100)
          const rawPct = opt.rawSimilarity != null ? Math.round(opt.rawSimilarity * 100) : null
          const frontPct = opt.frontality != null ? Math.round(opt.frontality * 100) : null
          if (rawPct != null && frontPct != null) return `${status} ${emaPct}% (瞬${rawPct}/正${frontPct})`
          return `${status} ${emaPct}%`
        }
        return `${status} --%`
      }
      return `${opt.isLocked ? '追従中' : '候補'} #${opt.trackId}`
    },
    showPersonPreview (ev, src, label) {
      if (!ev || !ev.currentTarget || !src) return
      const rect = ev.currentTarget.getBoundingClientRect()
      const previewW = 148
      let left = rect.left + rect.width * 0.5 - previewW * 0.5
      left = Math.max(8, Math.min(window.innerWidth - previewW - 8, left))
      const top = rect.bottom + (this.currentPaneLockedCastId !== null ? 20 : 8)
      this.personPreview = { src, label: label || '', left, top }
    },

    // --- Three.js 初期化・投影 ---
    initThree () {
      const canvas = this.$refs.vrCanvas
      const video = this.$refs.vrVideo
      if (!canvas || !video) return

      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
      renderer.setClearColor(0x000000, 1)

      const scene = new THREE.Scene()
      const leftCamera = new THREE.PerspectiveCamera(75, 16 / 9, 1, 3000)
      leftCamera.position.set(100, 0, 0)
      const rightCamera = new THREE.PerspectiveCamera(75, 16 / 9, 1, 3000)
      rightCamera.position.set(100, 0, 0)

      const leftControls = new OrbitControls(leftCamera, canvas)
      leftControls.target.set(0, 0, 0)
      leftControls.enablePan = false
      leftControls.enableZoom = false
      leftControls.rotateSpeed = -0.5
      leftControls.update()

      const rightControls = new OrbitControls(rightCamera, canvas)
      rightControls.target.set(0, 0, 0)
      rightControls.enablePan = false
      rightControls.enableZoom = false
      rightControls.rotateSpeed = -0.5
      rightControls.enabled = false
      rightControls.update()

      // 手動操作検知 -> MANUAL_VIEW へ移行 (仕様 5.4)
      leftControls.addEventListener('start', () => this.onManualControlStart('left'))
      rightControls.addEventListener('start', () => this.onManualControlStart('right'))

      const videoTexture = new THREE.VideoTexture(video)
      videoTexture.minFilter = THREE.LinearFilter
      videoTexture.magFilter = THREE.LinearFilter
      videoTexture.format = THREE.RGBAFormat

      const material = new THREE.MeshBasicMaterial({ map: videoTexture, side: THREE.FrontSide })
      const frontGeom = new THREE.SphereGeometry(1000, 64, 48, Math.PI / 2, Math.PI)
      frontGeom.scale(-1, 1, 1)
      frontGeom.userData.baseUv = new Float32Array(frontGeom.attributes.uv.array)
      frontGeom.userData.isMirrored = false

      const frontMesh = new THREE.Mesh(frontGeom, material)
      scene.add(frontMesh)

      const rearGeom = new THREE.SphereGeometry(1000, 64, 48, -Math.PI / 2, Math.PI)
      rearGeom.scale(-1, 1, 1)
      rearGeom.userData.baseUv = new Float32Array(rearGeom.attributes.uv.array)
      rearGeom.userData.isMirrored = true
      const rearMesh = new THREE.Mesh(rearGeom, material)
      scene.add(rearMesh)

      this.vr = {
        renderer,
        scene,
        leftCamera,
        rightCamera,
        leftControls,
        rightControls,
        frontMesh,
        rearMesh,
        videoTexture,
        material
      }

      this.applyVrProjectionUVs(this.vrProjectionMode)
      this.handleResize()
    },

    disposeThree () {
      if (!this.vr) return
      try {
        this.vr.leftControls.dispose()
        this.vr.rightControls.dispose()
        this.vr.frontMesh.geometry.dispose()
        this.vr.rearMesh.geometry.dispose()
        this.vr.material.dispose()
        this.vr.videoTexture.dispose()
        this.vr.renderer.dispose()
      } catch (e) {}
      this.vr = null
    },

    applyGeometryProjectionUV (geometry, projectionMode) {
      if (!geometry || !geometry.attributes || !geometry.attributes.uv) return
      const uvs = geometry.attributes.uv
      const baseUv = geometry.userData && geometry.userData.baseUv
      const isMirrored = Boolean(geometry.userData && geometry.userData.isMirrored)

      if (projectionMode === 'fisheye190') {
        const pos = geometry.attributes.position
        const halfFovRad = ((190 * Math.PI) / 180) * 0.5
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i)
          const y = pos.getY(i)
          const z = pos.getZ(i)
          const r = Math.hypot(x, y, z) || 1
          const dx = isMirrored ? (x / r) : (-x / r)
          const dy = y / r
          const dz = -z / r
          const theta = Math.acos(Math.max(-1, Math.min(1, dx)))
          const rho = Math.min(1.0, theta / halfFovRad)
          const len2d = Math.hypot(dz, dy)
          const nx = len2d > 1e-6 ? (dz / len2d) : 0
          const ny = len2d > 1e-6 ? (dy / len2d) : 0
          const eyeU = Math.max(0, Math.min(1, 0.5 + 0.5 * rho * nx))
          const eyeV = Math.max(0, Math.min(1, 0.5 + 0.5 * rho * ny))
          const targetU = isMirrored ? (1.0 - eyeU) : eyeU
          uvs.setXY(i, targetU * 0.5, eyeV)
        }
      } else if (baseUv) {
        for (let i = 0; i < uvs.count; i++) {
          const u = baseUv[i * 2]
          const v = baseUv[i * 2 + 1]
          const targetU = isMirrored ? (1.0 - u) : u
          uvs.setXY(i, targetU * 0.5, v)
        }
      }
      uvs.needsUpdate = true
    },

    applyVrProjectionUVs (mode) {
      if (!this.vr) return
      this.applyGeometryProjectionUV(this.vr.frontMesh.geometry, mode)
      this.applyGeometryProjectionUV(this.vr.rearMesh.geometry, mode)
    },

    handleResize () {
      if (!this.vr || !this.$refs.playerContainer) return
      const rect = this.$refs.playerContainer.getBoundingClientRect()
      const w = Math.max(1, Math.floor(rect.width))
      const h = Math.max(1, Math.floor(rect.height))
      this.vr.renderer.setSize(w, h, false)
      if (this.doubleAngle) {
        const lw = Math.max(1, Math.round(w * (this.doubleAngleLeftRatio / 100)))
        const rw = Math.max(1, w - lw)
        this.vr.leftCamera.aspect = lw / h
        this.vr.leftCamera.updateProjectionMatrix()
        this.vr.rightCamera.aspect = rw / h
        this.vr.rightCamera.updateProjectionMatrix()
      } else {
        this.vr.leftCamera.aspect = w / h
        this.vr.leftCamera.updateProjectionMatrix()
      }
    },

    // --- 動画ロード・操作 ---
    loadVideoFile (file) {
      const video = this.$refs.vrVideo
      if (!video || !file) return
      this.vrProjectionMode = (file.projection === 'fisheye190' || file.projection === 'fisheye')
        ? 'fisheye190'
        : '180_sbs'
      this.applyVrProjectionUVs(this.vrProjectionMode)
      this.updateSpriteParams(file)
      if (this.engine) {
        this.engine.resetAll()
        this.syncEngineUiState()
      }

      this.isBuffering = true
      video.src = `/api/dms/file/${file.id}?dnt=true`
      video.playbackRate = this.playbackRate
      video.load()
      if (!this.disableAutoplay) {
        video.play().catch(() => {})
      }
      this.$nextTick(() => this.handleResize())
    },

    onVideoLoadedMetadata () {
      const video = this.$refs.vrVideo
      if (!video) return
      this.duration = video.duration || 0
    },
    onVideoTimeUpdate () {
      const video = this.$refs.vrVideo
      if (!video) return
      this.currentTime = video.currentTime || 0
      this.$emit('time-update', this.currentTime)
    },
    togglePlay () {
      const video = this.$refs.vrVideo
      if (!video) return
      if (video.paused) video.play().catch(() => {})
      else video.pause()
    },
    seekRelative (delta) {
      const video = this.$refs.vrVideo
      if (!video) return
      video.currentTime = Math.max(0, Math.min(this.duration || 0, (video.currentTime || 0) + delta))
    },
    seekTo (seconds) {
      const video = this.$refs.vrVideo
      if (!video || !Number.isFinite(seconds)) return
      video.currentTime = Math.max(0, seconds)
      this.currentTime = video.currentTime
      this.onSeekCommit()
    },
    onSeekInput (e) {
      const val = Number(e.target.value)
      this.currentTime = val
      const video = this.$refs.vrVideo
      if (video) video.currentTime = val
    },
    onSeekCommit () {
      // シーク時は古い MOT 履歴をリセットして誤結合を防ぐ
      if (this.engine) {
        this.engine.mot.reset()
        this.engine.panes.left.partEstimator.resetCache()
        this.engine.panes.right.partEstimator.resetCache()
      }
    },
    toggleMute () {
      this.isMuted = !this.isMuted
      const video = this.$refs.vrVideo
      if (video) video.muted = this.isMuted
    },
    onVolumeInput (e) {
      const v = Number(e.target.value)
      this.currentVolume = v
      this.isMuted = v <= 0.001
      const video = this.$refs.vrVideo
      if (video) {
        video.volume = v
        video.muted = this.isMuted
      }
    },
    cyclePlaybackRate () {
      const rates = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0]
      const idx = rates.indexOf(this.playbackRate)
      this.playbackRate = rates[(idx + 1) % rates.length]
      const video = this.$refs.vrVideo
      if (video) video.playbackRate = this.playbackRate
    },
    toggleViewMode () {
      this.viewMode = this.viewMode === 'vr' ? 'flat' : 'vr'
      if (this.viewMode === 'vr') this.$nextTick(() => this.handleResize())
    },
    toggleVrProjectionMode () {
      this.vrProjectionMode = this.vrProjectionMode === 'fisheye190' ? '180_sbs' : 'fisheye190'
      this.applyVrProjectionUVs(this.vrProjectionMode)
    },
    toggleFullscreen () {
      const el = this.$refs.playerContainer
      if (!el) return
      if (!document.fullscreenElement) {
        el.requestFullscreen && el.requestFullscreen().catch(() => {})
      } else {
        document.exitFullscreen && document.exitFullscreen().catch(() => {})
      }
    },
    onFullscreenChange () {
      this.isFullscreen = Boolean(document.fullscreenElement)
      this.$nextTick(() => this.handleResize())
    },
    resetCameraView () {
      if (!this.vr) return
      const cam = this.selectedPane === 'right' && this.doubleAngle ? this.vr.rightCamera : this.vr.leftCamera
      const ctrl = this.selectedPane === 'right' && this.doubleAngle ? this.vr.rightControls : this.vr.leftControls
      cam.position.set(100, 0, 0)
      cam.fov = 75
      cam.updateProjectionMatrix()
      ctrl.target.set(0, 0, 0)
      ctrl.update()
    },

    // --- サムネイルスプライト ---
    updateSpriteParams (file) {
      if (!file || !file.thumbnail_parameters) {
        this.spriteConfig = null
        return
      }
      const bust = file._thumbVersion ? `?v=${encodeURIComponent(file._thumbVersion)}` : ''
      const thumbnailUrl = '/api_custom/thumbnail/image/' + file.id + bust
      const parsed = parseThumbnailParams(file.thumbnail_parameters)
      const tileHeight = calculateTileHeight(file, parsed.resolution)
      const img = new Image()
      img.crossOrigin = 'Anonymous'
      img.src = thumbnailUrl
      img.onload = () => {
        this.spriteConfig = {
          url: thumbnailUrl,
          duration: file.duration,
          start: parsed.start,
          interval: parsed.interval,
          width: parsed.resolution,
          height: tileHeight,
          columns: Math.floor(img.naturalWidth / parsed.resolution),
          rows: Math.floor(img.naturalHeight / tileHeight)
        }
      }
      img.onerror = () => { this.spriteConfig = null }
    },
    onSeekHover (e) {
      const cfg = this.spriteConfig
      if (!cfg || !this.duration) return
      const rect = e.currentTarget.getBoundingClientRect()
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
      this.hoverTime = ratio * this.duration
      const idx = Math.max(0, Math.floor((this.hoverTime - cfg.start) / Math.max(0.1, cfg.interval)))
      const col = idx % Math.max(1, cfg.columns)
      const row = Math.min(Math.max(0, cfg.rows - 1), Math.floor(idx / Math.max(1, cfg.columns)))
      this.hoverThumbBgPos = `-${col * cfg.width}px -${row * cfg.height}px`
      this.hoverThumbLeft = Math.max(0, Math.min(rect.width - cfg.width, e.clientX - rect.left - cfg.width * 0.5))
      this.hoverThumbVisible = true
    },

    // --- 追従モード・チューニング・対象選択 ---
    toggleTrackingMode (modeId) {
      const paneKey = this.selectedPane
      const cfg = this.paneConfigs[paneKey]
      if (cfg.enabled && cfg.targetType === modeId) {
        cfg.enabled = false
        this.engine.resetPane(paneKey)
        this.syncEngineUiState()
        return
      }
      cfg.targetType = modeId
      cfg.targetRatio = this.partRatios[modeId] || DEFAULT_PART_RATIOS[modeId] || 0.55
      cfg.enabled = true
      this.engine.warmup()
      this.engine.resetPane(paneKey)
      this.syncEngineUiState()
    },
    onPartRatioInput (val) {
      const cfg = this.paneConfigs[this.selectedPane]
      cfg.targetRatio = val
      this.$set(this.partRatios, cfg.targetType, val)
      try { localStorage.setItem(PART_RATIOS_KEY, JSON.stringify(this.partRatios)) } catch (e) {}
    },
    resetPartRatios () {
      this.partRatios = { ...DEFAULT_PART_RATIOS }
      this.paneConfigs.left.targetRatio = this.partRatios[this.paneConfigs.left.targetType]
      this.paneConfigs.right.targetRatio = this.partRatios[this.paneConfigs.right.targetType]
      try { localStorage.removeItem(PART_RATIOS_KEY) } catch (e) {}
    },
    applyTuningToControllers () {
      if (!this.engine) return
      this.engine.detectIntervalMs = this.detectIntervalMs
      ;['left', 'right'].forEach(k => {
        const cc = this.engine.panes[k].cameraController
        cc.minFov = this.minFov
        cc.maxFov = this.maxFov
        cc.dirSmooth = this.dirSmooth
        cc.fovSmooth = this.fovSmooth
      })
      try {
        localStorage.setItem(TUNING_KEY, JSON.stringify({
          minFov: this.minFov,
          maxFov: this.maxFov,
          dirSmooth: this.dirSmooth,
          fovSmooth: this.fovSmooth,
          detectIntervalMs: this.detectIntervalMs
        }))
      } catch (e) {}
    },
    selectDetectedTrack (opt) {
      if (!this.engine || !opt) return
      const paneKey = this.selectedPane
      const cfg = this.paneConfigs[paneKey]
      if (!cfg.enabled) cfg.enabled = true
      this.engine.getPane(paneKey).targetManager.selectByTrackId(opt.trackId)
      this.syncEngineUiState()
    },
    async selectCastActor (actor) {
      if (!this.engine || !actor) return
      const paneKey = this.selectedPane
      const cfg = this.paneConfigs[paneKey]
      if (!cfg.enabled) cfg.enabled = true

      this.castLockLoading = true
      try {
        let refs = getCachedActorFaceEmbeddings(actor.id)
        if (!Array.isArray(refs) || refs.length === 0) {
          const urls = []
          if (actor.face_image_url) urls.push(actor.face_image_url)
          if (actor.image_url && actor.image_url !== actor.face_image_url) urls.push(actor.image_url)
          const extracted = []
          for (let i = 0; i < urls.length; i++) {
            const img = await new Promise((resolve) => {
              const el = new Image()
              el.crossOrigin = 'anonymous'
              el.onload = () => resolve(el)
              el.onerror = () => resolve(null)
              el.src = this.formatCastImageURL(urls[i], '400,fit')
            })
            if (!img) continue
            const emb = await extractFaceRecEmbeddingFromImage(img)
            if (emb) extracted.push(emb)
          }
          refs = extracted
          if (refs.length > 0) setCachedActorFaceEmbeddings(actor.id, refs)
        }
        this.engine.getPane(paneKey).targetManager.selectByCastActor(actor.id, refs)
        this.syncEngineUiState()
      } finally {
        this.castLockLoading = false
      }
    },
    clearPaneTarget (paneKey) {
      if (!this.engine) return
      this.engine.getPane(paneKey).targetManager.reset()
      this.engine.resetPane(paneKey)
      this.syncEngineUiState()
    },
    onManualControlStart (paneKey) {
      if (!this.engine) return
      if (!this.paneConfigs[paneKey].enabled) return
      this.engine.getPane(paneKey).targetManager.enterManualView()
      this.syncEngineUiState()
    },
    resumeTrackingFromManual (paneKey) {
      if (!this.engine) return
      this.engine.getPane(paneKey).targetManager.resumeFromManualView(this.engine.activeTracks)
      this.syncEngineUiState()
    },

    // --- キャンバス操作 (パン・ズーム・クリック選択 Raycaster) ---
    getPaneAtClientX (clientX) {
      if (!this.doubleAngle || !this.$refs.vrCanvas) return 'left'
      const rect = this.$refs.vrCanvas.getBoundingClientRect()
      const splitX = rect.left + rect.width * (this.doubleAngleLeftRatio / 100)
      return clientX < splitX ? 'left' : 'right'
    },
    onCanvasPointerDown (e) {
      this.clickCandidates = []
      const pane = this.getPaneAtClientX(e.clientX)
      this.selectedPane = pane
      this.pointerDownPane = pane
      this.pointerDownPos = { x: e.clientX, y: e.clientY }
      if (this.vr) {
        this.vr.leftControls.enabled = pane === 'left'
        this.vr.rightControls.enabled = this.doubleAngle && pane === 'right'
      }
    },
    onCanvasPointerUp (e) {
      if (!this.pointerDownPos || !this.vr || !this.engine) return
      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y)
      const pane = this.pointerDownPane
      this.pointerDownPos = null
      // ドラッグではなくクリックだった場合: Raycaster で対象人物選択 (仕様 5.1)
      if (moved > 5 || this.engine.activeTracks.length === 0) return

      const rect = this.$refs.vrCanvas.getBoundingClientRect()
      let localX = e.clientX - rect.left
      let viewW = rect.width
      if (this.doubleAngle) {
        const splitW = rect.width * (this.doubleAngleLeftRatio / 100)
        if (pane === 'left') {
          viewW = splitW
        } else {
          localX -= splitW
          viewW = rect.width - splitW
        }
      }
      const ndcX = (localX / Math.max(1, viewW)) * 2 - 1
      const ndcY = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
      const cam = pane === 'right' && this.doubleAngle ? this.vr.rightCamera : this.vr.leftCamera

      const hit = raycastClickToLeftEyeImage(ndcX, ndcY, cam, this.vr.frontMesh, this.vrProjectionMode)
      if (!hit) return

      const tm = this.engine.getPane(pane).targetManager
      const hits = tm.findTracksAtPoint(this.engine.activeTracks, hit.x, hit.y)
      if (hits.length === 1) {
        if (!this.paneConfigs[pane].enabled) this.paneConfigs[pane].enabled = true
        tm.selectByTrackId(hits[0].id)
        this.syncEngineUiState()
      } else if (hits.length > 1) {
        this.clickCandidates = hits
        this.clickCandidatePos = {
          left: Math.min(rect.width - 190, Math.max(8, e.clientX - rect.left)),
          top: Math.min(rect.height - 140, Math.max(8, e.clientY - rect.top))
        }
      }
    },
    confirmClickCandidate (track) {
      const pane = this.selectedPane
      if (!this.paneConfigs[pane].enabled) this.paneConfigs[pane].enabled = true
      this.engine.getPane(pane).targetManager.selectByTrackId(track.id)
      this.clickCandidates = []
      this.syncEngineUiState()
    },
    onCanvasWheel (e) {
      if (!this.vr) return
      const pane = this.getPaneAtClientX(e.clientX)
      const cam = pane === 'right' && this.doubleAngle ? this.vr.rightCamera : this.vr.leftCamera
      cam.fov = Math.max(this.minFov, Math.min(this.maxFov, cam.fov + Math.sign(e.deltaY) * 4))
      cam.updateProjectionMatrix()
      this.onManualControlStart(pane)
    },
    startDividerDrag (e) {
      this.dividerDragging = true
      const onMove = (ev) => {
        if (!this.dividerDragging || !this.$refs.playerContainer) return
        const rect = this.$refs.playerContainer.getBoundingClientRect()
        const pct = Math.max(20, Math.min(80, ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100))
        this.$emit('update:doubleAngleLeftRatio', Math.round(pct))
      }
      const onUp = () => {
        this.dividerDragging = false
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    },

    // --- UI 自動非表示 ---
    onUserActivity () {
      this.showControls = true
      if (this.controlsTimer) clearTimeout(this.controlsTimer)
      this.controlsTimer = setTimeout(() => {
        if (!this.isPaused && !this.isZoomTuningOpen) {
          this.showControls = false
        }
      }, 2800)
    },
    onContainerMouseLeave () {
      this.personPreview = null
      if (!this.isPaused && !this.isZoomTuningOpen) {
        this.showControls = false
      }
    },

    // --- メイン描画ループ (AI推論と完全非同期) ---
    syncEngineUiState () {
      if (!this.engine) return
      this.paneState.left = this.engine.panes.left.targetManager.state
      this.paneState.right = this.engine.panes.right.targetManager.state
      this.paneClamped.left = this.engine.panes.left.cameraController.clampedAtBoundary
      this.paneClamped.right = this.engine.panes.right.cameraController.clampedAtBoundary
      this.liveTrackThumbs = this.engine.liveTrackThumbs
      this.engineMetrics = { ...this.engine.metrics }
    },
    startRenderLoop () {
      let lastFrameTime = performance.now()
      const tick = () => {
        if (this._destroyed) return
        this.rafId = requestAnimationFrame(tick)
        if (!this.vr || this.viewMode !== 'vr') return

        const now = performance.now()
        const dtSec = Math.min(0.05, Math.max(0.004, (now - lastFrameTime) / 1000))
        lastFrameTime = now

        const video = this.$refs.vrVideo
        const curMediaTime = video ? (video.currentTime || 0) : 0

        // 非同期 AI 解析をスケジュール（描画を絶対にブロックしない）
        if (this.engine && video && video.readyState >= 2) {
          this.engine.stepAnalysis(video, {
            projectionMode: this.vrProjectionMode,
            paneConfigs: this.paneConfigs,
            doubleAngle: this.doubleAngle,
            activeThumbPane: this.selectedPane,
            cupSize: this.resolvedCupSize
          }).then((updated) => {
            if (updated && !this._destroyed) {
              this.syncEngineUiState()
            }
          })
        }

        // 各ペインのカメラ更新 (TRACKING かつ手動操作でない場合のみ)
        const applyPaneCamera = (paneKey, cam, ctrl) => {
          const cfg = this.paneConfigs[paneKey]
          const p = this.engine && this.engine.panes[paneKey]
          if (cfg && cfg.enabled && p && p.targetManager.state === TRACK_STATE.TRACKING && p.lastRegion) {
            p.cameraController.updateTarget(
              p.lastRegion,
              p.lastRegionTime,
              curMediaTime,
              cam,
              ctrl,
              this.vrProjectionMode,
              cfg.targetRatio
            )
            p.cameraController.applySmoothing(cam, ctrl, dtSec)
          }
        }

        applyPaneCamera('left', this.vr.leftCamera, this.vr.leftControls)
        if (this.doubleAngle) {
          applyPaneCamera('right', this.vr.rightCamera, this.vr.rightControls)
        }

        // Three.js レンダリング (単眼 / ダブルアングル)
        const size = new THREE.Vector2()
        this.vr.renderer.getSize(size)
        const w = size.x
        const h = size.y
        if (w <= 0 || h <= 0) return

        if (this.doubleAngle) {
          const lw = Math.max(1, Math.round(w * (this.doubleAngleLeftRatio / 100)))
          const rw = Math.max(1, w - lw)
          this.vr.renderer.setScissorTest(true)

          this.vr.renderer.setViewport(0, 0, lw, h)
          this.vr.renderer.setScissor(0, 0, lw, h)
          this.vr.renderer.render(this.vr.scene, this.vr.leftCamera)

          this.vr.renderer.setViewport(lw, 0, rw, h)
          this.vr.renderer.setScissor(lw, 0, rw, h)
          this.vr.renderer.render(this.vr.scene, this.vr.rightCamera)

          this.vr.renderer.setScissorTest(false)
        } else {
          this.vr.renderer.setScissorTest(false)
          this.vr.renderer.setViewport(0, 0, w, h)
          this.vr.renderer.render(this.vr.scene, this.vr.leftCamera)
        }
      }
      this.rafId = requestAnimationFrame(tick)
    }
  }
}
</script>

<style scoped>
.new-vr-player-root {
  position: relative;
  width: 100%;
  height: 100%;
  background: #000;
  overflow: hidden;
  user-select: none;
  outline: none;
}

.vr-video-el {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.vr-video-el.is-flat-visible {
  position: relative;
  width: 100%;
  height: 100%;
  opacity: 1;
  object-fit: contain;
  pointer-events: auto;
}

.vr-canvas-el {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
}

.vr-canvas-el:active {
  cursor: grabbing;
}

.double-angle-divider {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 4px;
  margin-left: -2px;
  background: rgba(148, 163, 184, 0.5);
  cursor: col-resize;
  z-index: 1200;
}

.double-angle-divider:hover {
  background: #38bdf8;
}

/* 左上ステータス & 診断 HUD */
.status-hud {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 1400;
  display: flex;
  flex-direction: column;
  gap: 5px;
  pointer-events: none;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.45);
  color: #e2e8f0;
  font-size: 11px;
  font-weight: 700;
  backdrop-filter: blur(6px);
  pointer-events: auto;
  cursor: pointer;
}

.status-pill.is-selected {
  border-color: #38bdf8;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #64748b;
}

.status-pill.is-tracking .status-dot { background: #22c55e; }
.status-pill.is-reconfirming .status-dot { background: #f59e0b; }
.status-pill.is-lost .status-dot { background: #ef4444; }
.status-pill.is-manual_view .status-dot { background: #38bdf8; }

.status-pane-tag {
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.25);
  color: #7dd3fc;
}

.status-ratio {
  color: #93c5fd;
  font-variant-numeric: tabular-nums;
}

.status-warn {
  color: #fbbf24;
  font-size: 10px;
}

.status-resume-btn {
  margin-left: 4px;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid #38bdf8;
  background: rgba(56, 189, 248, 0.2);
  color: #e0f2fe;
  font-size: 10px;
  cursor: pointer;
}

.diag-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(100, 116, 139, 0.35);
  color: #94a3b8;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  width: fit-content;
}

/* 右上人物ロックバー */
.person-lock-bar {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 1500;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.45);
  backdrop-filter: blur(6px);
}

.person-lock-label {
  font-size: 10px;
  font-weight: 700;
  color: #cbd5e1;
}

.person-lock-sep {
  width: 1px;
  height: 20px;
  background: rgba(148, 163, 184, 0.35);
  margin: 0 2px;
}

.person-lock-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.person-lock-btn {
  width: 36px;
  height: 36px;
  padding: 0;
  border-radius: 999px;
  border: 2px solid rgba(148, 163, 184, 0.55);
  overflow: hidden;
  background: #0f172a;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.14s ease;
}

.person-lock-btn:hover {
  transform: scale(1.1);
  border-color: #38bdf8;
}

.person-lock-btn.is-active {
  border-color: #f43f5e;
  box-shadow: 0 0 0 2px rgba(244, 63, 94, 0.4);
}

.person-lock-btn.is-cast.is-active,
.person-lock-btn.is-cast-match {
  border-color: #22c55e;
  box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.45);
}

.person-lock-btn.is-loading {
  opacity: 0.55;
  cursor: wait;
}

.person-lock-btn img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center top;
}

.person-lock-sim {
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  color: #cbd5e1;
  font-variant-numeric: tabular-nums;
}

.person-lock-sim.is-match {
  color: #4ade80;
}

.person-lock-clear {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.4);
  background: rgba(30, 41, 59, 0.9);
  color: #e2e8f0;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.person-lock-preview {
  position: fixed;
  z-index: 1600;
  width: 148px;
  padding: 6px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.96);
  border: 1px solid rgba(129, 140, 248, 0.7);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.65);
  pointer-events: none;
}

.person-lock-preview img {
  display: block;
  width: 100%;
  height: 136px;
  object-fit: cover;
  object-position: center top;
  border-radius: 7px;
}

.person-lock-preview-label {
  margin-top: 4px;
  font-size: 11px;
  font-weight: 700;
  color: #f8fafc;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* クリック候補メニュー */
.click-candidate-menu {
  position: absolute;
  z-index: 1550;
  min-width: 160px;
  padding: 8px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.95);
  border: 1px solid rgba(56, 189, 248, 0.6);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.click-candidate-title {
  font-size: 11px;
  font-weight: 700;
  color: #93c5fd;
  margin-bottom: 2px;
}

.click-candidate-btn,
.click-candidate-cancel {
  padding: 4px 8px;
  border-radius: 5px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(30, 41, 59, 0.9);
  color: #f8fafc;
  font-size: 11px;
  cursor: pointer;
  text-align: left;
}

.click-candidate-btn:hover {
  border-color: #38bdf8;
  background: rgba(56, 189, 248, 0.22);
}

/* 右サイドドック */
.mode-dock {
  position: absolute;
  right: 10px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1350;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 6px 5px;
  border-radius: 14px;
  background: rgba(15, 23, 42, 0.8);
  border: 1px solid rgba(148, 163, 184, 0.35);
  opacity: 0.35;
  transition: opacity 0.2s ease;
}

.mode-dock.is-visible,
.mode-dock:hover {
  opacity: 1;
}

.dock-pane-switch {
  display: flex;
  gap: 3px;
  margin-bottom: 2px;
}

.dock-pane-btn {
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 4px;
  border: 1px solid rgba(148, 163, 184, 0.4);
  background: rgba(30, 41, 59, 0.9);
  color: #cbd5e1;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}

.dock-pane-btn.is-active {
  background: #0284c7;
  border-color: #38bdf8;
  color: #fff;
}

.dock-mode-btn {
  width: 32px;
  height: 30px;
  padding: 0;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.3);
  background: rgba(30, 41, 59, 0.85);
  color: #e2e8f0;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.dock-mode-btn:hover {
  border-color: #38bdf8;
}

.dock-mode-btn.is-active {
  background: rgba(14, 165, 233, 0.32);
  border-color: #38bdf8;
  color: #7dd3fc;
}

.dock-sep {
  width: 22px;
  height: 1px;
  background: rgba(148, 163, 184, 0.35);
  margin: 2px 0;
}

/* チューニング HUD */
.zoom-tuning-hud {
  position: absolute;
  right: 58px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1450;
  width: 250px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.94);
  border: 1px solid rgba(56, 189, 248, 0.55);
  color: #e2e8f0;
  font-size: 11px;
}

.tuning-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 700;
  margin-bottom: 8px;
  color: #7dd3fc;
}

.tuning-close {
  border: none;
  background: transparent;
  color: #cbd5e1;
  font-size: 15px;
  cursor: pointer;
}

.tuning-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 7px;
}

.tuning-row input[type='range'] {
  width: 100%;
}

.tuning-select {
  background: #1e293b;
  color: #f8fafc;
  border: 1px solid #475569;
  border-radius: 4px;
  padding: 2px 6px;
  font-size: 11px;
}

.tuning-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 4px;
}

.tuning-reset-btn {
  padding: 3px 8px;
  border-radius: 5px;
  border: 1px solid #64748b;
  background: #1e293b;
  color: #e2e8f0;
  font-size: 10px;
  cursor: pointer;
}

/* 下部コントロールバー */
.controls-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1400;
  padding: 8px 12px 10px;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.88), rgba(0, 0, 0, 0));
  opacity: 0;
  transition: opacity 0.2s ease;
  pointer-events: none;
}

.controls-bar.is-visible {
  opacity: 1;
  pointer-events: auto;
}

.seek-bar-wrap {
  position: relative;
  width: 100%;
  margin-bottom: 6px;
}

.seek-bar {
  width: 100%;
  cursor: pointer;
  accent-color: #38bdf8;
}

.seek-thumb-preview {
  position: absolute;
  bottom: 24px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.7);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.7);
  pointer-events: none;
  overflow: hidden;
}

.seek-thumb-time {
  position: absolute;
  bottom: 2px;
  right: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  font-size: 10px;
  font-weight: 700;
}

.controls-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.controls-left,
.controls-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ctrl-btn {
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(15, 23, 42, 0.85);
  color: #f8fafc;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ctrl-btn:hover,
.ctrl-btn.is-active {
  border-color: #38bdf8;
  color: #7dd3fc;
}

.vol-slider {
  width: 68px;
  accent-color: #38bdf8;
}

.time-text {
  font-size: 11px;
  color: #cbd5e1;
  font-variant-numeric: tabular-nums;
}

.loading-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.35);
  pointer-events: none;
  z-index: 1500;
}

.spinner {
  width: 36px;
  height: 36px;
  border: 3px solid rgba(255, 255, 255, 0.25);
  border-top-color: #38bdf8;
  border-radius: 999px;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
