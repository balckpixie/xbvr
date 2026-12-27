<template>
  <div class="vr-player-wrapper">
    <div class="vr-canvas-container"
      :class="{ 'is-flat': viewMode === 'flat' }"
      @pointerdown="onCanvasMouseDown"
      @pointermove="onCanvasMouseMove"
      @pointerup="onCanvasMouseUp"
      @pointercancel="onCanvasPointerCancel"
      @mouseleave="handleMouseLeave"
      @contextmenu.prevent
      >
      <canvas v-show="viewMode === 'vr'" ref="vrCanvas" class="vr-canvas"></canvas>
      <!-- Step 1: VRビューポート上の3D投影人物検出枠オーバーレイ -->
      <canvas v-show="viewMode === 'vr' && isPersonDetEnabled && showDetOverlay" ref="detOverlayCanvas" class="fun-det-overlay"></canvas>

      <!-- Step 1: 人物検出ステータス（ダブルアングル時のみ左上にL/Rペイン別表示） -->
      <div
        v-if="viewMode === 'vr' && isPersonDetEnabled && doubleAngle"
        class="fun-det-hud"
        @mousedown.stop
        @pointerdown.stop
        @click.stop
      >
        <!-- Step 3: ペイン別 追従状態ピル (左ウィンドウ左上: Lのみ / 右は右上リボン下へ配置) -->
        <div class="fun-state-row">
          <div
            class="fun-state-pill"
            :class="[
              `is-${(paneTrackState.left || 'UNSELECTED').toLowerCase()}`,
              { 'is-selected': doubleAngle && activePane === 'left' }
            ]"
            @click.stop="setActivePane('left')"
          >
            <span class="fun-state-dot"></span>
            <span class="fun-state-pane">L</span>
            <span class="fun-state-mode">[{{ getFunModeLabel(paneTrackMode.left) }}]</span>
            <span>{{ getFunStateLabel(paneTrackState.left) }}</span>
            <span v-if="paneTargetLabel.left" class="fun-state-target">{{ paneTargetLabel.left }}</span>
            <span v-if="paneBoundaryClamped.left" class="fun-state-warn" title="投影境界クランプ中">⚠境界</span>
            <button
              v-if="paneTrackState.left === 'MANUAL_VIEW'"
              type="button"
              class="fun-resume-btn"
              @click.stop="resumeFunTracking('left')"
            >追従へ戻る</button>
          </div>
        </div>
      </div>

      <!-- Step 1: 左眼元映像全体ミニマップ & 追跡統計（左下） -->
      <div
        v-if="viewMode === 'vr'"
        v-show="showDetMinimap"
        class="fun-det-bottom-left"
        :class="{ 'is-controls-hidden': !uiVisible }"
        @mousedown.stop
        @pointerdown.stop
        @click.stop
      >
        <div class="fun-det-minimap-wrap">
          <canvas ref="detMinimapCanvas" width="200" height="200" class="fun-det-minimap-canvas"></canvas>
          <div class="fun-det-minimap-status">
            <template v-if="isPersonDetEnabled">
              <span class="fun-det-dot"></span>
              <span>追跡: {{ detTracks.length }}人</span>
              <span v-if="crowdedTrackCount > 0" class="fun-det-crowd-badge">⚠密集 {{ crowdedTrackCount }}</span>
              <template v-if="detStatusMsg">
                <span class="fun-det-status-sep">|</span>
                <span class="fun-det-status-msg">{{ detStatusMsg }}</span>
              </template>
              <template v-else>
                <span class="fun-det-status-sep">|</span>
                <span>{{ detInferMs }}ms</span>
                <span class="fun-det-status-sep">|</span>
                <span>{{ detFps }}fps</span>
              </template>
            </template>
            <template v-else>
              <span class="fun-det-dot is-off"></span>
              <span class="fun-det-status-msg">追従 OFF</span>
            </template>
          </div>
        </div>
      </div>

      <!-- Step 3: 右上 HUD（人物ロックバー + 追従設定/ミニマップアイコン + 設定パネル） -->
      <div
        v-if="viewMode === 'vr' && (isPersonDetEnabled || liveTrackThumbs.length >= 1 || castActors.length >= 1)"
        class="fun-top-right-hud"
        @mousedown.stop
        @pointerdown.stop
        @wheel.stop
      >
        <div class="fun-person-lock-bar">
          <!-- 統合ステータス表示 -->
          <button
            v-if="isPersonDetEnabled"
            type="button"
            class="fun-ribbon-status"
            :class="[
              `is-${(paneTrackState[activePane] || 'UNSELECTED').toLowerCase()}`,
              { 'is-clickable': paneTrackState[activePane] === 'MANUAL_VIEW' }
            ]"
            :title="paneTrackState[activePane] === 'MANUAL_VIEW' ? 'クリックで追従へ戻る' : `追従モード: ${getFunModeLabel(paneTrackMode[activePane])}${paneTargetLabel[activePane] ? ' / ' + paneTargetLabel[activePane] : ''}`"
            @click.stop="paneTrackState[activePane] === 'MANUAL_VIEW' && resumeFunTracking(activePane)"
          >
            <span class="fun-ribbon-dot"></span>
            <span class="fun-ribbon-status-text">{{ getFunStateLabel(paneTrackState[activePane]) }}</span>
            <span v-if="paneBoundaryClamped[activePane]" class="fun-ribbon-warn" title="投影境界クランプ中">⚠</span>
          </button>

          <div v-if="visibleLiveTrackThumbs.length >= 1" class="fun-ribbon-group">
            <span class="fun-lock-label">検出</span>
            <div class="fun-ribbon-thumbs">
              <button
                v-for="opt in visibleLiveTrackThumbs"
                :key="`fun-trk-${opt.trackId}`"
                type="button"
                class="fun-lock-btn"
                :class="{
                  'is-active': opt.isLocked,
                  'is-cast-match': opt.isCastMatched,
                  'is-reconfirming': !opt.isStale && opt.isReconfirming,
                  'is-detected': !opt.isStale && !opt.isLocked && !opt.isCastMatched && !opt.isReconfirming,
                  'is-stale': opt.isStale
                }"
                :title="opt.isStale ? '未検出（一時保持中）' : (opt.isLocked || opt.isCastMatched ? '追従中' : (opt.isReconfirming ? '再確認中' : '検出中'))"
                @mouseenter="showFunTrackPreview($event, opt)"
                @mouseleave="funPersonPreview = null"
                @click.stop="selectFunTrackById(opt.trackId)"
              >
                <img :src="opt.dataUrl" :alt="`ID#${opt.trackId}`" />
                <span
                  v-if="activePaneHasRefs"
                  class="fun-lock-sim-overlay"
                  :class="{ 'is-match': opt.isCastMatched || opt.isLocked }"
                >
                  {{ opt.similarity != null ? `${Math.round(opt.similarity * 100)}%` : '--%' }}
                </span>
              </button>
            </div>
          </div>

          <div v-if="castActors.length >= 1" class="fun-ribbon-group">
            <span class="fun-lock-label">出演</span>
            <div class="fun-ribbon-thumbs">
              <button
                v-for="ca in castActors"
                :key="`fun-cast-${ca.id}`"
                type="button"
                class="fun-lock-btn is-cast"
                :class="{
                  'is-active': activePaneLockedCastId === ca.id,
                  'is-loading': castLockLoading && activePaneLockedCastId === ca.id
                }"
                @mouseenter="showFunPersonPreview($event, formatCastImageURL(ca.face_image_url || ca.image_url), ca.name)"
                @mouseleave="funPersonPreview = null"
                @click.stop="selectFunCastActor(ca)"
              >
                <img
                  :src="formatCastImageURL(ca.face_image_url || ca.image_url)"
                  :alt="ca.name"
                  @error="$event.target.src = '/ui/images/blank_female_profile.png'"
                />
              </button>
            </div>
          </div>

          <div
            v-if="paneTrackState[activePane] !== 'UNSELECTED'"
            class="fun-ribbon-actions"
          >
            <button
              type="button"
              class="fun-lock-icon-btn is-clear"
              title="追従対象を解除"
              aria-label="追従対象を解除"
              @click.stop="clearFunTarget(activePane)"
            >
              <span class="material-icons">close</span>
            </button>
          </div>
        </div>

        <!-- ダブルアングル時: 右ウィンドウの追従状態ピルを検出・出演バーの下に表示 -->
        <div
          v-if="isPersonDetEnabled && doubleAngle"
          class="fun-state-pill fun-state-pill-right"
          :class="[
            `is-${(paneTrackState.right || 'UNSELECTED').toLowerCase()}`,
            { 'is-selected': activePane === 'right' }
          ]"
          @click.stop="setActivePane('right')"
        >
          <span class="fun-state-dot"></span>
          <span class="fun-state-pane">R</span>
          <span class="fun-state-mode">[{{ getFunModeLabel(paneTrackMode.right) }}]</span>
          <span>{{ getFunStateLabel(paneTrackState.right) }}</span>
          <span v-if="paneTargetLabel.right" class="fun-state-target">{{ paneTargetLabel.right }}</span>
          <span v-if="paneBoundaryClamped.right" class="fun-state-warn" title="投影境界クランプ中">⚠境界</span>
          <button
            v-if="paneTrackState.right === 'MANUAL_VIEW'"
            type="button"
            class="fun-resume-btn"
            @click.stop="resumeFunTracking('right')"
          >追従へ戻る</button>
        </div>

        <!-- 追従パラメータ調整パネル（スピード・遊び/不感帯・操作） -->
        <div
          v-if="isPersonDetEnabled && showTrackTuning"
          class="fun-track-tuning-panel"
          @mousedown.stop
          @pointerdown.stop
          @wheel.stop
          @click.stop
        >
          <div class="fun-track-tuning-header">
            <span class="fun-track-tuning-title">追従パラメータ</span>
            <div class="fun-track-tuning-header-actions">
              <button type="button" class="fun-track-tuning-reset" @click.stop="resetTrackTuning">リセット</button>
              <button
                type="button"
                class="fun-track-tuning-close"
                title="閉じる"
                aria-label="閉じる"
                @click.stop="showTrackTuning = false"
              >×</button>
            </div>
          </div>
          <div class="fun-track-tuning-actions">
            <button
              type="button"
              class="fun-track-action-btn"
              :class="{ 'is-active': detPreferWebGpu && detActiveProvider === 'webgpu' }"
              :disabled="detProviderSwitching"
              :title="detProviderNote ? `WebGPU切替失敗: ${detProviderNote}` : `推論バックエンド切替 (現在: ${detActiveProvider.toUpperCase()})`"
              @click.stop="toggleDetWebGpu"
            >
              {{ detProviderSwitching ? '切替中...' : (detActiveProvider === 'webgpu' ? 'GPU' : (detProviderNote ? 'WASM (GPU不可)' : 'WASM')) }}
            </button>
            <button
              type="button"
              class="fun-track-action-btn"
              title="Track IDをリセット"
              @click.stop="resetMotTracks"
            >
              IDリセット
            </button>
            <button
              type="button"
              class="fun-track-action-btn"
              :class="{ 'is-active': showDetOverlay }"
              title="メイン画面上の人物検出枠の表示/非表示"
              @click.stop="showDetOverlay = !showDetOverlay; needsUpdate = true"
            >
              {{ showDetOverlay ? '検出枠 ON' : '検出枠 OFF' }}
            </button>
          </div>
          <div class="fun-track-tuning-actions">
            <button
              type="button"
              class="fun-track-action-btn"
              :class="{ 'is-active': adaptiveFaceLearning }"
              title="作品内で宣材と高一致した顔を出演者ごとに記憶し、同一シーン内での再識別精度を高めます"
              @click.stop="toggleAdaptiveFaceLearning"
            >
              {{ adaptiveFaceLearning ? `学習 ON (${activeAdaptedCount}/6)` : '学習 OFF' }}
            </button>
            <button
              type="button"
              class="fun-track-action-btn"
              :disabled="activeSceneAdaptedTotal === 0"
              title="このシーンで記憶した作品内顔をクリア"
              @click.stop="resetSceneAdaptedFaces"
            >
              学習リセット
            </button>
          </div>
          <div class="fun-track-tuning-section">
            <label class="fun-track-tuning-row">
              <span class="fun-track-tuning-label">追従スピード</span>
              <input
                type="range"
                class="fun-track-slider is-compact"
                min="1"
                max="20"
                step="1"
                :value="speedToSlider(trackDirSpeed)"
                @input="onTrackDirSpeedSlider($event.target.value)"
              />
              <span class="fun-track-tuning-val is-compact">{{ speedToSlider(trackDirSpeed) }}</span>
            </label>
            <label class="fun-track-tuning-row">
              <span class="fun-track-tuning-label">ズームスピード</span>
              <input
                type="range"
                class="fun-track-slider is-compact"
                min="1"
                max="20"
                step="1"
                :value="speedToSlider(trackZoomSpeed)"
                @input="onTrackZoomSpeedSlider($event.target.value)"
              />
              <span class="fun-track-tuning-val is-compact">{{ speedToSlider(trackZoomSpeed) }}</span>
            </label>
            <label class="fun-track-tuning-row">
              <span class="fun-track-tuning-label">遊び：ズーム不感帯</span>
              <input
                type="range"
                class="fun-track-slider is-compact"
                min="0"
                max="30"
                step="1"
                v-model.number="trackZoomDeadband"
                @input="saveTrackTuningSettings"
              />
              <span class="fun-track-tuning-val is-compact">{{ trackZoomDeadband }}%</span>
            </label>
            <label class="fun-track-tuning-row">
              <span class="fun-track-tuning-label">遊び：位置不感帯</span>
              <input
                type="range"
                class="fun-track-slider is-compact"
                min="0"
                max="15"
                step="0.5"
                v-model.number="trackPosDeadband"
                @input="saveTrackTuningSettings"
              />
              <span class="fun-track-tuning-val is-compact">{{ trackPosDeadband.toFixed(1) }}°</span>
            </label>
            <label class="fun-track-tuning-row">
              <span class="fun-track-tuning-label">IDロスト保持時間</span>
              <input
                type="range"
                class="fun-track-slider is-compact"
                min="1"
                max="15"
                step="0.5"
                v-model.number="trackLostHoldSec"
                @input="onTrackLostHoldSecInput"
              />
              <span class="fun-track-tuning-val is-compact">{{ trackLostHoldSec.toFixed(1) }}秒</span>
            </label>
          </div>
          <div class="fun-track-tuning-sep"></div>
          <div class="fun-track-tuning-subheader">
            <span>初期倍率（全8モード）</span>
            <span class="fun-track-current-badge">現在: {{ getFunModeLabel(activePaneTrackMode) }}</span>
          </div>
          <div class="fun-track-mode-ratios">
            <label
              v-for="mKey in funTrackModes"
              :key="`mr-${mKey}`"
              class="fun-track-mode-row"
              :class="{ 'is-current-mode': mKey === activePaneTrackMode }"
            >
              <span class="fun-track-mode-label">{{ getFunModeLabel(mKey) }}</span>
              <input
                type="range"
                class="fun-track-slider is-compact"
                min="0.25"
                max="1.80"
                step="0.05"
                :value="modeFillRatios[mKey]"
                @input="onModeFillRatioInput(mKey, $event.target.value)"
              />
              <span class="fun-track-tuning-val is-compact">{{ Math.round((modeFillRatios[mKey] || 0.85) * 100) }}%</span>
            </label>
          </div>
        </div>
      </div>

      <!-- Step 3: ホバー拡大プレビュー -->
      <div
        v-if="funPersonPreview"
        class="fun-person-preview"
        :style="{ left: `${funPersonPreview.left}px`, top: `${funPersonPreview.top}px` }"
      >
        <img
          :src="funPersonPreview.src"
          :alt="funPersonPreview.label"
          @error="$event.target.src = '/ui/images/blank_female_profile.png'"
        />
        <template v-if="funPersonPreview.meta">
          <div class="fun-preview-head">
            <span class="fun-preview-badge" :class="`is-${funPersonPreview.meta.tone}`">{{ funPersonPreview.meta.status }}</span>
            <span class="fun-preview-id">ID#{{ funPersonPreview.meta.trackId }}</span>
          </div>
          <div v-if="funPersonPreview.meta.hasStats" class="fun-preview-stats">
            <div class="fun-preview-stat-row">
              <span>類似度</span>
              <span class="fun-preview-stat-val">{{ funPersonPreview.meta.emaText }}</span>
            </div>
            <div v-if="funPersonPreview.meta.rawText" class="fun-preview-stat-row">
              <span>直近値</span>
              <span class="fun-preview-stat-val">{{ funPersonPreview.meta.rawText }}</span>
            </div>
            <div v-if="funPersonPreview.meta.frontText" class="fun-preview-stat-row">
              <span>正面度</span>
              <span class="fun-preview-stat-val">{{ funPersonPreview.meta.frontText }}</span>
            </div>
          </div>
        </template>
        <div v-else class="fun-person-preview-label">{{ funPersonPreview.label }}</div>
      </div>

      <!-- Step 3: クリック選択で複数Boxが重なった場合の候補ピッカー -->
      <div
        v-if="clickCandidates.length > 1"
        class="fun-click-picker"
        :style="{ left: `${clickPickerPos.left}px`, top: `${clickPickerPos.top}px` }"
        @mousedown.stop
        @pointerdown.stop
        @click.stop
      >
        <div class="fun-click-picker-title">追従対象を選択</div>
        <button
          v-for="cand in clickCandidates"
          :key="`fcp-${cand.id}`"
          type="button"
          class="fun-click-picker-btn"
          @click="confirmFunClickCandidate(cand)"
        >
          ID#{{ cand.id }} (信頼度 {{ Math.round(cand.score * 100) }}%)
        </button>
        <button type="button" class="fun-click-picker-cancel" @click="clickCandidates = []">閉じる</button>
      </div>

      <!-- Step 4: 画面端 8種追従対象モードドック（シングル: 右端 / ダブルアングル: 左端=左画面・右端=右画面） -->
      <template v-if="viewMode === 'vr'">
        <div
          v-for="dock in funTrackingDocks"
          :key="`fun-dock-${dock.side}`"
          class="track-edge-stack"
          :class="[`is-${dock.side}`, { 'vr-controls-hide': !uiVisible }]"
          @mousedown.stop
          @mouseup.stop
          @pointerdown.stop
          @pointerup.stop
        >
          <div class="track-edge-dock" @wheel.prevent.stop="onFunTrackDockWheel($event, dock.pane)">
            <span v-if="dock.label" class="track-dock-pane-tag" :class="{ 'is-tracking-on': isPersonDetEnabled }">
              {{ dock.label }}
            </span>

            <!-- 1. 顔 -->
            <button
              type="button"
              class="track-dock-btn"
              :class="{ 'is-active': isPersonDetEnabled && paneTrackMode[dock.pane] === 'face' }"
              @click.stop="selectFunTrackMode('face', dock.pane)"
              :title="`${dock.label ? dock.label + ': ' : ''}顔追従`"
            >
              <span class="material-icons">face</span>
            </button>

            <!-- 2. 口 -->
            <button
              type="button"
              class="track-dock-btn"
              :class="{ 'is-active': isPersonDetEnabled && paneTrackMode[dock.pane] === 'mouth' }"
              @click.stop="selectFunTrackMode('mouth', dock.pane)"
              :title="`${dock.label ? dock.label + ': ' : ''}口追従`"
            >
              <svg class="bust-icon-svg" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M3.5 12.0 Q7.5 6.8 12.0 8.8 Q16.5 6.8 20.5 12.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M3.5 12.0 Q12.0 18.8 20.5 12.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M5.2 12.0 Q9.0 11.2 12.0 12.2 Q15.0 11.2 18.8 12.0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              </svg>
            </button>

            <!-- 3. バスト -->
            <button
              type="button"
              class="track-dock-btn"
              :class="{ 'is-active': isPersonDetEnabled && paneTrackMode[dock.pane] === 'bust' }"
              @click.stop="selectFunTrackMode('bust', dock.pane)"
              :title="`${dock.label ? dock.label + ': ' : ''}バスト追従`"
            >
              <svg class="bust-icon-svg" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M6.2 6.4 A5.2 5.4 0 1 0 11.3 14.0" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="butt" />
                <path d="M17.8 6.4 A5.2 5.4 0 1 1 12.7 14.0" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="butt" />
                <circle cx="6.5" cy="13.2" r="1.5" fill="currentColor" opacity="0.82" />
                <circle cx="17.5" cy="13.2" r="1.5" fill="currentColor" opacity="0.82" />
              </svg>
            </button>

            <!-- 4. Vゾーン -->
            <button
              type="button"
              class="track-dock-btn"
              :class="{ 'is-active': isPersonDetEnabled && paneTrackMode[dock.pane] === 'vzone' }"
              @click.stop="selectFunTrackMode('vzone', dock.pane)"
              :title="`${dock.label ? dock.label + ': ' : ''}Vゾーン追従`"
            >
              <svg class="bust-icon-svg" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M4.5 4.0 Q3.2 12.0 5.5 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
                <path d="M19.5 4.0 Q20.8 12.0 18.5 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
                <path d="M6.0 8.5 L12.0 16.5 L18.0 8.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M12.0 16.5 L12.0 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
              </svg>
            </button>

            <!-- 5. トルソー -->
            <button
              type="button"
              class="track-dock-btn"
              :class="{ 'is-active': isPersonDetEnabled && paneTrackMode[dock.pane] === 'torso' }"
              @click.stop="selectFunTrackMode('torso', dock.pane)"
              :title="`${dock.label ? dock.label + ': ' : ''}トルソー追従`"
            >
              <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
                <path d="M10.2 2.4 L13.8 2.4 L13.9 3.6 C14.0 4.3 15.2 4.9 17.2 5.4 C19.0 5.9 19.6 7.5 18.8 9.6 C18.1 11.3 17.2 12.4 16.8 13.8 C16.5 15.0 17.2 16.6 18.1 18.2 C18.7 19.3 19.0 20.5 19.1 21.5 L4.9 21.5 C5.0 20.5 5.3 19.3 5.9 18.2 C6.8 16.6 7.5 15.0 7.2 13.8 C6.8 12.4 5.9 11.3 5.2 9.6 C4.4 7.5 5.0 5.9 6.8 5.4 C8.8 4.9 10.0 4.3 10.1 3.6 Z" fill="currentColor" />
              </svg>
            </button>

            <!-- 6. バストトップ（バストアップ） -->
            <button
              type="button"
              class="track-dock-btn"
              :class="{ 'is-active': isPersonDetEnabled && paneTrackMode[dock.pane] === 'busttop' }"
              @click.stop="selectFunTrackMode('busttop', dock.pane)"
              :title="`${dock.label ? dock.label + ': ' : ''}バストトップ追従`"
            >
              <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
                <defs>
                  <mask :id="`fun-busttop-cutout-${dock.pane}`">
                    <rect x="0" y="0" width="24" height="24" fill="white" />
                    <path d="M7.1 17.0 C6.7 18.6 6.6 20.1 6.5 21.8" fill="none" stroke="black" stroke-width="1.4" stroke-linecap="round" />
                    <path d="M8.0 16.0 A2.4 2.5 0 0 0 12.1 18.0" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                    <path d="M16.9 17.0 C17.3 18.6 17.4 20.1 17.5 21.8" fill="none" stroke="black" stroke-width="1.4" stroke-linecap="round" />
                  </mask>
                </defs>
                <path :mask="`url(#fun-busttop-cutout-${dock.pane})`" d="M12 2.4 C9.1 2.4 7.7 4.4 7.5 6.8 C7.3 8.4 6.6 9.8 6.4 10.7 C7.3 11.4 8.5 11.5 9.6 11.1 L9.6 12.6 C6.5 13.1 5.0 14.5 4.4 17.5 L3.8 21.5 L20.2 21.5 L19.6 17.5 C19.0 14.5 17.5 13.1 14.4 12.6 L14.4 11.1 C15.5 11.5 16.7 11.4 17.6 10.7 C17.4 9.8 16.7 8.4 16.5 6.8 C16.3 4.4 14.9 2.4 12 2.4 Z" fill="currentColor" />
              </svg>
            </button>

            <!-- 7. 上半身 -->
            <button
              type="button"
              class="track-dock-btn"
              :class="{ 'is-active': isPersonDetEnabled && paneTrackMode[dock.pane] === 'upper' }"
              @click.stop="selectFunTrackMode('upper', dock.pane)"
              :title="`${dock.label ? dock.label + ': ' : ''}上半身追従`"
            >
              <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
                <defs>
                  <mask :id="`fun-upper-cutout-${dock.pane}`">
                    <rect x="0" y="0" width="24" height="24" fill="white" />
                    <path d="M8.4 17.8 L12.0 21.0 L15.6 17.8" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
                    <path d="M12.0 21.0 L12.0 22.4" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                  </mask>
                </defs>
                <path :mask="`url(#fun-upper-cutout-${dock.pane})`" d="M12 1.6 C9.8 1.6 8.8 3.2 8.6 5.0 C8.4 6.2 7.8 7.2 7.6 7.8 C8.4 8.3 9.4 8.4 10.2 8.0 L10.2 9.2 C7.6 9.6 6.2 10.6 5.8 12.6 C5.6 13.6 6.1 14.4 6.8 15.0 C7.5 16.0 7.6 17.2 6.8 18.8 C6.1 20.1 5.9 21.2 5.9 22.0 L18.1 22.0 C18.1 21.2 17.9 20.1 17.2 18.8 C16.4 17.2 16.5 16.0 17.2 15.0 C17.9 14.4 18.4 13.6 18.2 12.6 C17.8 10.6 16.4 9.6 13.8 9.2 L13.8 8.0 C14.6 8.4 15.6 8.3 16.4 7.8 C16.2 7.2 15.6 6.2 15.4 5.0 C15.2 3.2 14.2 1.6 12 1.6 Z" fill="currentColor" />
              </svg>
            </button>

            <!-- 8. 全身 -->
            <button
              type="button"
              class="track-dock-btn"
              :class="{ 'is-active': isPersonDetEnabled && paneTrackMode[dock.pane] === 'body' }"
              @click.stop="selectFunTrackMode('body', dock.pane)"
              :title="`${dock.label ? dock.label + ': ' : ''}全身追従`"
            >
              <span class="material-icons">accessibility_new</span>
            </button>
          </div>
        </div>
      </template>

      <!-- シングル/ダブルアングル用の独立操作オーバーレイ + スプリットバー -->
      <div
        v-show="viewMode === 'vr'"
        ref="vrInteractionLayer"
        class="vr-interaction-layer"
        :class="{ 'is-double-angle': doubleAngle, 'is-resizing': isResizingSplit }"
      >
        <div
          ref="leftPaneOverlay"
          class="vr-pane-overlay"
          :style="doubleAngle ? { flex: '0 0 auto', width: `calc(${doubleAngleLeftRatio}% - 5px)` } : { flex: '1 1 100%' }"
          @pointerdown="setActivePane('left')"
        ></div>
        <div
          v-show="doubleAngle"
          class="vr-split-bar"
          title="ドラッグして左右の幅比率を変更（ダブルクリックで30:70に戻す）"
          @mousedown.stop
          @mouseup.stop
          @pointerdown.stop.prevent="startSplitResize"
          @pointerup.stop
          @dblclick.stop="resetSplitRatio"
        >
          <span class="vr-split-bar-handle"></span>
        </div>
        <div
          v-show="doubleAngle"
          ref="rightPaneOverlay"
          class="vr-pane-overlay"
          style="flex: 1 1 0%;"
          @pointerdown="setActivePane('right')"
        ></div>
      </div>

      <video
        v-show="viewMode === 'flat'"
        ref="vrVideo"
        class="flat-video"
        :style="videoEnhanceStyle"
        crossorigin="anonymous"
        playsinline
        muted
        @play="isPaused = false"
        @pause="isPaused = true"
        @waiting="isBuffering = true"
        @seeking="isBuffering = true"
        @playing="isBuffering = false"
        @seeked="isBuffering = false"
        @canplay="isBuffering = false"
        @loadedmetadata="onLoadedMetadata"
        @timeupdate="onTimeUpdate"
        @ended="$emit('ended')"
      ></video>
      
      <div v-if="!isReady" class="vr-loading">
        <div class="loader"></div>
      </div>


      <!-- 拡大縮小率チューニングHUD -->
      <div
        v-if="viewMode === 'vr' && isZoomTuningMode"
        class="zoom-tuning-hud"
        @mousedown.stop
        @mouseup.stop
        @pointerdown.stop
        @pointerup.stop
        @wheel.stop
      >
        <div class="zoom-tuning-header">
          <span class="zoom-tuning-title">拡大縮小率チューニング</span>
          <span class="zoom-tuning-total">{{ totalZoomLabel }}</span>
          <button type="button" class="zoom-tuning-reset" @click.stop="resetZoomTuning">リセット</button>
          <button type="button" class="zoom-tuning-close" title="閉じる" @click.stop="isZoomTuningMode = false">×</button>
        </div>
        <div class="zoom-tuning-row">
          <div class="zoom-tuning-label">
            <span>FOV (視野角)</span>
            <span class="zoom-tuning-val">{{ Number(currentFov).toFixed(1) }}° ({{ fovZoomRatio.toFixed(2) }}x)</span>
          </div>
          <input
            type="range"
            class="zoom-tuning-slider"
            :min="minFov"
            :max="maxFov"
            step="0.5"
            :value="currentFov"
            @input="onTuningFovInput($event.target.value)"
          />
        </div>
        <div class="zoom-tuning-row">
          <div class="zoom-tuning-label">
            <span>カメラ距離 (Dist)</span>
            <span class="zoom-tuning-val">{{ currentDistance }} ({{ distZoomRatio.toFixed(2) }}x)</span>
          </div>
          <input
            type="range"
            class="zoom-tuning-slider"
            :min="tuningMinDist"
            :max="tuningMaxDist"
            step="5"
            :value="currentDistance"
            @input="setCameraDistance($event.target.value)"
          />
        </div>
        <div class="zoom-tuning-limits">
          <label class="zoom-limit-field">
            <span>minDist</span>
            <input type="number" min="10" max="999" step="10" v-model.number="tuningMinDist" @change="applyTuningLimits" />
          </label>
          <label class="zoom-limit-field">
            <span>maxDist</span>
            <input type="number" min="200" max="5000" step="50" v-model.number="tuningMaxDist" @change="applyTuningLimits" />
          </label>
          <label class="zoom-limit-field">
            <span>minFov</span>
            <input type="number" min="5" max="80" step="1" v-model.number="minFov" @change="applyTuningLimits" />
          </label>
          <label class="zoom-limit-field">
            <span>maxFov</span>
            <input type="number" min="40" max="170" step="5" v-model.number="maxFov" @change="applyTuningLimits" />
          </label>
        </div>

      </div>

      <div
        class="vr-controls"
        :class="{ 'vr-controls-hide': !uiVisible }"
        @mousedown.stop
        @mouseup.stop
        @pointerdown.stop
        @pointerup.stop
      >
        
        <div class="control-row seek-bar-row" @mousedown.stop>
          <!-- サムネイルプレビュー: hoverTime を表示 -->
          <div 
            v-if="spriteConfig" 
            class="thumbnail-preview" 
            :style="thumbnailStyle"
          >
            <!-- 画像エリアのすぐ下に時間を配置 -->
            <div class="thumbnail-time-container">
              <span class="thumbnail-time">{{ formatTime(hoverTime) }}</span>
            </div>
          </div>

          <span class="time-display seek-time is-current">{{ formatTime(currentTime) }}</span>
          <input 
            type="range" 
            class="seek-bar" 
            step="0.001"
            :min="0" 
            :max="duration" 
            :value="currentTime"
            @mousedown="onSeekStart"
            @input="onSeekInput"
            @mouseup="onSeekEnd"
            @mousemove="updateThumbnail"
            @mouseleave="thumbnailStyle.display = 'none'"
          >
          <span class="time-display seek-time is-total">{{ formatTime(duration) }}</span>
        </div>

        <div class="control-row button-row" @mousedown.stop>
          <!-- ＜再生コントロール＞ -->
          <div class="ctrl-group">
            <button type="button" class="ctrl-btn" @click="togglePlay" :title="isPaused ? '再生' : '一時停止'">
              <span class="material-icons">{{ isPaused ? 'play_arrow' : 'pause' }}</span>
            </button>
            <button type="button" class="ctrl-btn" @click="onStop" title="停止">
              <span class="material-icons">stop</span>
            </button>
            <button type="button" class="ctrl-btn" @click="onRewind" title="10秒戻し">
              <span class="material-icons">replay_10</span>
            </button>
            <button type="button" class="ctrl-btn" @click="onFastForward" title="10秒送り">
              <span class="material-icons">forward_10</span>
            </button>
          </div>

          <!-- ＜映像・補正＞ -->
          <div class="ctrl-group">
            <button
              type="button"
              class="ctrl-btn mode-toggle-btn vr-pill-btn"
              :class="{ 'is-active': viewMode === 'flat' }"
              @click.stop="toggleViewMode"
              :title="viewMode === 'vr' ? 'Flat (2D) モードに切替' : 'VR モードに切替'"
            >
              <span class="vr-badge-pill">{{ viewMode === 'vr' ? 'VR' : 'Flat' }}</span>
            </button>

            <button
              v-if="viewMode === 'vr'"
              type="button"
              class="ctrl-btn is-proj-btn"
              :class="{ 'is-active': vrProjectionMode === 'fisheye190' }"
              @click.stop="toggleVrProjectionMode"
              :title="vrProjectionMode === 'fisheye190' ? 'SBS 180° 表示に切替' : 'Fisheye 190° 表示に切替'"
            >
              <span class="proj-label">{{ vrProjectionMode === 'fisheye190' ? 'F190°' : '180°' }}</span>
            </button>

            <button
              v-if="viewMode === 'vr'"
              type="button"
              class="ctrl-btn"
              :class="{ 'is-active': isRearVisible }"
              @click.stop="toggleRearMesh"
              title="背面映像の表示/非表示"
            >
              <span class="material-icons">photo_camera</span>
            </button>

            <button
              v-if="viewMode === 'vr'"
              type="button"
              class="ctrl-btn"
              :class="{ 'is-active': isDistortionCorrected }"
              @click.stop="setDistortion(!isDistortionCorrected)"
              :title="isDistortionCorrected ? 'ゆがみ補正 ON (クリックで標準表示)' : 'ゆがみ補正 OFF / 標準表示 (クリックで補正ON)'"
            >
              <span class="material-icons">grid_on</span>
            </button>

            <button
              type="button"
              class="ctrl-btn"
              :class="{ 'is-active': isAutoEnhance }"
              @click.stop="toggleAutoEnhance"
              :title="isAutoEnhance ? 'カラー補正 (自動): ON (クリックでOFF)' : 'カラー補正 (自動): OFF (クリックでON)'"
            >
              <span class="material-icons">palette</span>
            </button>
          </div>

          <span v-if="viewMode === 'vr'" class="ctrl-sep"></span>

          <!-- ＜ズーム＞ -->
          <div v-if="viewMode === 'vr'" class="ctrl-group">
            <button
              type="button"
              class="ctrl-btn is-text-btn"
              @click.stop="resetFovToBase"
              title="等倍リセット (FOVのみ基準値に戻す)"
            >
              <span>1.0x</span>
            </button>

            <button
              type="button"
              class="ctrl-btn is-stacked"
              :class="{ 'is-active': currentFov <= minFov }"
              @click.stop="setFov(minFov)"
              :title="`最大ズーム (FOV ${minFov}°)`"
            >
              <span class="material-icons">zoom_in</span>
              <span class="ctrl-sub-label">MAX</span>
            </button>

            <button
              type="button"
              class="ctrl-btn is-stacked"
              :class="{ 'is-active': currentFov >= maxFov }"
              @click.stop="setFov(maxFov)"
              :title="`最小ズーム (FOV ${maxFov}°)`"
            >
              <span class="material-icons">zoom_out</span>
              <span class="ctrl-sub-label">MIN</span>
            </button>

            <button
              type="button"
              class="ctrl-btn"
              :class="{ 'is-active': isFovZoomMode }"
              @click.stop="toggleFovZoomMode"
              :title="isFovZoomMode ? '視野角ズーム ON (ホイールで拡大/縮小)' : '視野角ズーム OFF (Ctrl+ホイールで拡大/縮小)'"
            >
              <span class="material-icons">open_in_full</span>
            </button>

            <button
              type="button"
              class="ctrl-btn is-ratio-btn"
              :class="{ 'is-active': isZoomTuningMode }"
              @click.stop="toggleZoomTuningMode"
              title="拡大縮小率チューニング (現在倍率表示 & 調整)"
            >
              <span class="material-icons">tune</span>
              <span class="ctrl-ratio-text">{{ totalZoomLabel }}</span>
            </button>
          </div>

          <span v-if="viewMode === 'vr'" class="ctrl-sep"></span>

          <!-- ＜AI追従・表示＞ -->
          <div v-if="viewMode === 'vr'" class="ctrl-group">
            <button
              type="button"
              class="ctrl-btn is-stacked"
              :class="{ 'is-active': isPersonDetEnabled }"
              @click.stop="togglePersonDetection"
              :title="isPersonDetEnabled ? '自動追従 (AI解析): ON (クリックでOFF)' : '自動追従 (AI解析): OFF (クリックでON)'"
            >
              <span class="material-icons">person</span>
              <span class="ctrl-sub-label">AUTO</span>
            </button>

            <button
              type="button"
              class="ctrl-btn"
              :class="{ 'is-active': showDetMinimap }"
              @click.stop="showDetMinimap = !showDetMinimap"
              title="ミニマップ表示 / 非表示"
            >
              <span class="material-icons">picture_in_picture_alt</span>
            </button>

            <button
              type="button"
              class="ctrl-btn"
              :class="{ 'is-active': showDetOverlay }"
              @click.stop="showDetOverlay = !showDetOverlay; needsUpdate = true"
              :title="showDetOverlay ? '検出枠表示: ON (クリックでOFF)' : '検出枠表示: OFF (クリックでON)'"
              aria-label="検出枠表示"
            >
              <span class="material-icons">crop_free</span>
            </button>

            <button
              type="button"
              class="ctrl-btn is-stacked"
              :class="{ 'is-active': isPersonDetEnabled && showTrackTuning }"
              :disabled="!isPersonDetEnabled"
              @click.stop="showTrackTuning = !showTrackTuning"
              title="追従パラメータ設定"
              aria-label="追従パラメータ設定"
            >
              <span class="material-icons">center_focus_strong</span>
              <span class="ctrl-sub-label">SET</span>
            </button>
          </div>

          <span v-if="viewMode === 'vr'" class="ctrl-sep"></span>

          <!-- ＜再生設定・システム＞ -->
          <div class="ctrl-group">
            <button type="button" class="ctrl-btn" :class="{ 'is-active': isMuted }" @click="onToggleMute" :title="isMuted ? 'ミュート解除' : 'ミュート'">
              <span class="material-icons">{{ isMuted ? 'volume_off' : 'volume_up' }}</span>
            </button>
            <input type="range" class="volume-bar" min="0" max="1" step="0.1" @input="onVolumeChange" title="音量">

            <button v-if="viewMode === 'vr'" type="button" class="ctrl-btn" @click.stop="onRecenter" title="ホーム / 視点リセット">
              <span class="material-icons">home</span>
            </button>
            <button type="button" class="ctrl-btn" @click="onToggleFullScreen" title="全画面表示">
              <span class="material-icons">fullscreen</span>
            </button>
          </div>
        </div>

      </div>
    </div>

    <!-- ローディングオーバーレイ -->
    <div v-if="isBuffering" class="loading-overlay">
      <div class="spinner"></div>
    </div>

  </div>
</template>

<script>
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';
import { calculateTileHeight, parseThumbnailParams } from '@/utils/thumbnailSprite';
import { FrameExtractor } from '@/utils/newplayer/frameExtractor';
import { PersonDetector } from '@/utils/newplayer/personDetector';
import { MultiObjectTracker } from '@/utils/newplayer/tracker';
import { TargetManager, TRACK_STATE } from '@/utils/newplayer/targetManager';
import { CameraController } from '@/utils/newplayer/cameraController';
import { PartEstimator } from '@/utils/newplayer/partEstimator';
import { computeFrameRegion } from '@/utils/newplayer/framingController';
import { leftEyeImageToSpherePoint, directionToLeftEyeImage, raycastClickToLeftEyeImage } from '@/utils/newplayer/projectionMapper';
import { detectFacesWithYuNet, detectFacesWithYuNetBitmap } from '@/utils/yunetDetector';
import {
  extractFaceRecEmbedding,
  extractFaceRecEmbeddingFromImage,
  getCachedActorFaceEmbeddings,
  setCachedActorFaceEmbeddings
} from '@/utils/faceRecognizer';

const TRACK_COLORS = ['#22c55e', '#38bdf8', '#f59e0b', '#f472b6', '#a78bfa', '#84cc16', '#fb923c', '#2dd4bf'];

const ZOOM_TUNING_SETTINGS_STORAGE_KEY = 'xbvr_funplayer_zoom_tuning_v1';
const TRACK_TUNING_SETTINGS_STORAGE_KEY = 'xbvr_funplayer_track_tuning_v1';
const MODE_FILL_RATIOS_STORAGE_KEY = 'xbvr_funplayer_mode_ratios_v1';

const FUN_TRACK_MODES = ['face', 'mouth', 'bust', 'vzone', 'torso', 'busttop', 'upper', 'body'];
const FUN_MODE_LABELS = {
  face: '顔',
  mouth: '口',
  bust: 'バスト',
  vzone: 'Vゾーン',
  torso: 'トルソー',
  busttop: 'バストトップ',
  upper: '上半身',
  body: '全身'
};
const DEFAULT_MODE_FILL_RATIOS = {
  face: 0.55,
  mouth: 0.38,
  bust: 0.55,
  vzone: 0.55,
  torso: 1.02,
  busttop: 1.05,
  upper: 1.10,
  body: 1.15
};

function loadModeFillRatios () {
  const out = { ...DEFAULT_MODE_FILL_RATIOS };
  try {
    const raw = localStorage.getItem(MODE_FILL_RATIOS_STORAGE_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return out;
    const legacyDefaults = { torso: [0.78, 0.82], busttop: [0.82], upper: [0.86], body: [0.88] };
    for (let i = 0; i < FUN_TRACK_MODES.length; i++) {
      const k = FUN_TRACK_MODES[i];
      if (typeof parsed[k] === 'number' && Number.isFinite(parsed[k])) {
        const legacies = legacyDefaults[k];
        if (legacies && legacies.some(v => Math.abs(parsed[k] - v) < 1e-4)) {
          continue;
        }
        out[k] = Math.max(0.25, Math.min(1.80, parsed[k]));
      }
    }
  } catch (e) {
    // ignore
  }
  return out;
}

const TRACK_SPEED_MIN = 0.001;
const TRACK_SPEED_MAX = 0.045;

function loadTrackTuningSettings () {
  const defaults = {
    trackDirSpeed: 0.008,
    trackZoomSpeed: 0.006,
    trackZoomDeadband: 8,
    trackPosDeadband: 2.5,
    trackLostHoldSec: 3.5,
    adaptiveFaceLearning: true
  };
  try {
    const raw = localStorage.getItem(TRACK_TUNING_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      trackDirSpeed: typeof parsed.trackDirSpeed === 'number' ? Math.max(TRACK_SPEED_MIN, Math.min(TRACK_SPEED_MAX, parsed.trackDirSpeed)) : defaults.trackDirSpeed,
      trackZoomSpeed: typeof parsed.trackZoomSpeed === 'number' ? Math.max(TRACK_SPEED_MIN, Math.min(TRACK_SPEED_MAX, parsed.trackZoomSpeed)) : defaults.trackZoomSpeed,
      trackZoomDeadband: typeof parsed.trackZoomDeadband === 'number' ? Math.max(0, Math.min(30, parsed.trackZoomDeadband)) : defaults.trackZoomDeadband,
      trackPosDeadband: typeof parsed.trackPosDeadband === 'number' ? Math.max(0, Math.min(15, parsed.trackPosDeadband)) : defaults.trackPosDeadband,
      trackLostHoldSec: typeof parsed.trackLostHoldSec === 'number' ? Math.max(1, Math.min(15, parsed.trackLostHoldSec)) : defaults.trackLostHoldSec,
      adaptiveFaceLearning: typeof parsed.adaptiveFaceLearning === 'boolean' ? parsed.adaptiveFaceLearning : defaults.adaptiveFaceLearning
    };
  } catch (e) {
    return defaults;
  }
}

function loadZoomTuningSettings () {
  const defaults = {
    minFov: 15,
    maxFov: 100,
    tuningMinDist: 10,
    tuningMaxDist: 1200,
    hasCustomDistLimits: false
  };
  try {
    const raw = localStorage.getItem(ZOOM_TUNING_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    const minFov = typeof parsed.minFov === 'number' ? Math.max(5, Math.min(165, parsed.minFov)) : defaults.minFov;
    const maxFov = typeof parsed.maxFov === 'number' ? Math.max(minFov + 5, Math.min(175, parsed.maxFov)) : Math.max(minFov + 5, defaults.maxFov);
    const tuningMinDist = typeof parsed.tuningMinDist === 'number' ? Math.max(10, Math.min(999, parsed.tuningMinDist)) : defaults.tuningMinDist;
    const tuningMaxDist = typeof parsed.tuningMaxDist === 'number' ? Math.max(tuningMinDist + 10, Math.min(5000, parsed.tuningMaxDist)) : Math.max(tuningMinDist + 10, defaults.tuningMaxDist);
    return {
      minFov,
      maxFov,
      tuningMinDist,
      tuningMaxDist,
      hasCustomDistLimits: typeof parsed.tuningMinDist === 'number' || typeof parsed.tuningMaxDist === 'number'
    };
  } catch (e) {
    return defaults;
  }
}

export default {
  name: 'FunVr180Player',
  props: {
    file: { type: Object, default: null },
    disableAutoplay: { type: Boolean, default: false },
    doubleAngle: { type: Boolean, default: false },
    doubleAngleLeftRatio: { type: Number, default: 30 },
    actorCupSize: { type: String, default: '' },
    castActors: { type: Array, default: () => [] }
  },
  data() {
    const savedZoomTuning = loadZoomTuningSettings();
    const savedTrackTuning = loadTrackTuningSettings();
    return {
      isReady: false,
      isPaused: true,
      isMuted: true,
      currentVolume: 1.0,
      lastVolume: 1.0,
      isSeeking: false,
      isBuffering: false,
      isDragging: false,
      dragStartX: 0,
      dragStartY: 0,
      isRearVisible: true,
      viewMode: 'vr',
      vrProjectionMode: '180_sbs',
      isAutoEnhance: localStorage.getItem('xbvr_vrplayer_auto_enhance') === 'true',
      enhanceBrightness: 1.0,
      enhanceContrast: 1.0,
      enhanceHighlightCompress: 0.0,
      targetEnhanceBrightness: 1.0,
      targetEnhanceContrast: 1.0,
      targetEnhanceHighlightCompress: 0.0,
      autoEnhanceTimer: null,
      autoEnhanceCanvas: null,
      autoEnhanceCtx: null,
      autoEnhanceTimeline: null,
      autoEnhanceTimelineIndex: -1,
      autoEnhanceFrameCount: 0,
      isDistortionCorrected: true,
      isFovZoomMode: false,
      isZoomTuningMode: false,
      currentFov: 50,
      currentDistance: 100,
      minFov: savedZoomTuning.minFov,
      maxFov: savedZoomTuning.maxFov,
      tuningMinDist: savedZoomTuning.tuningMinDist,
      tuningMaxDist: savedZoomTuning.tuningMaxDist,
      hasCustomDistLimits: savedZoomTuning.hasCustomDistLimits,
      baseFov: 75,
      correctedFov: 50,
      activePane: 'left',
      isSplitting: false,
      splitStartX: 0,
      splitStartRatio: 30,
      splitContainerWidth: 0,
      isFullScreen: false,
      mouseMoved: false,
      vr: {
        scene: null,
        camera: null,
        cameraRight: null,
        renderer: null,
        controls: null,
        controlsRight: null,
        frontMesh: null,
        rearMesh: null,
        commonMaterial: null,
        enhanceUniforms: null,
        videoTexture: null,
        animationId: null,
        renderSize: null,
        videoFrameCallbackId: null,
        hasNewVideoFrame: false,
        lastRenderedVideoTime: -1
      },
      needsUpdate: true,
      resizeObserver: null,
      uiVisible: false,
      uiTimer: null,
      currentTime: 0,
      duration: 0,
      spriteConfig: null,
      _spriteImage: null,
      hoverVisible: false,
      hoverTime: 0,
      hoverThumbLeft: 0,
      hoverStyle: {
        left: '0px',
        backgroundImage: '',
        backgroundPosition: '0px 0px',
        width: '160px',
        height: '90px'
      },
      // Step 1/2/3: 左眼元映像抽出 + 人物検出 + MOT + TargetManager + CameraController
      isPersonDetEnabled: false,
      funDefaultFillRatio: 0.88,
      showDetMinimap: false,
      showDetOverlay: false,
      showTrackTuning: false,
      trackDirSpeed: savedTrackTuning.trackDirSpeed,
      trackZoomSpeed: savedTrackTuning.trackZoomSpeed,
      trackZoomDeadband: savedTrackTuning.trackZoomDeadband,
      trackPosDeadband: savedTrackTuning.trackPosDeadband,
      trackLostHoldSec: savedTrackTuning.trackLostHoldSec,
      adaptiveFaceLearning: savedTrackTuning.adaptiveFaceLearning,
      activeAdaptedCount: 0,
      activeSceneAdaptedTotal: 0,
      detPersonBoxes: [],
      detTracks: [],
      detInferMs: 0,
      detFps: 0,
      detIntervalMs: 360,
      detStatusMsg: '',
      detPreferWebGpu: false,
      detActiveProvider: 'wasm',
      detProviderSwitching: false,
      detProviderNote: '',
      paneTrackState: {
        left: TRACK_STATE.UNSELECTED,
        right: TRACK_STATE.UNSELECTED
      },
      paneTrackMode: {
        left: 'busttop',
        right: 'busttop'
      },
      funTrackModes: FUN_TRACK_MODES,
      modeFillRatios: loadModeFillRatios(),
      showAllModeRatios: false,
      paneTargetLabel: {
        left: '',
        right: ''
      },
      paneBoundaryClamped: {
        left: false,
        right: false
      },
      liveTrackThumbs: [],
      castLockLoading: false,
      funPersonPreview: null,
      clickCandidates: [],
      clickPickerPos: { left: 20, top: 20 },
      activePaneLockedCastId: null,
      activePaneHasRefs: false
    };
  },
  watch: {
    file: {
      handler(newFile) {
        if (newFile && this.isReady) {
          this.updateVideoSource(newFile);
        }
      },
      immediate: false
    },
    doubleAngle(enabled) {
      if (!enabled) {
        this.activePane = 'left';
        if (this.vr.controls) this.vr.controls.enabled = true;
        if (this.vr.controlsRight) this.vr.controlsRight.enabled = false;
      } else if (this.vr.camera && this.vr.cameraRight && this.vr.controls && this.vr.controlsRight) {
        this.vr.cameraRight.position.copy(this.vr.camera.position);
        this.vr.cameraRight.quaternion.copy(this.vr.camera.quaternion);
        this.vr.cameraRight.fov = this.vr.camera.fov;
        this.vr.cameraRight.updateProjectionMatrix();
        this.vr.controlsRight.target.copy(this.vr.controls.target);
        this.vr.controlsRight.update();
        this.setActivePane(this.activePane);
      }
      this.needsUpdate = true;
      this.$nextTick(() => this.handleResize());
    },
    doubleAngleLeftRatio() {
      this.needsUpdate = true;
    }
  },
  computed: {
    visibleLiveTrackThumbs() {
      const list = Array.isArray(this.liveTrackThumbs) ? this.liveTrackThumbs : [];
      if (list.length <= 1) return list;
      const actives = list.filter(item => item && !item.isStale && item.faceBox);
      if (actives.length === 0) return list;
      const isSameFace = (a, b) => {
        const ix1 = Math.max(a.x1, b.x1);
        const iy1 = Math.max(a.y1, b.y1);
        const ix2 = Math.min(a.x2, b.x2);
        const iy2 = Math.min(a.y2, b.y2);
        const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
        const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
        const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
        if (inter / Math.max(1e-6, areaA + areaB - inter) > 0.28) return true;
        const ax = (a.x1 + a.x2) * 0.5;
        const ay = (a.y1 + a.y2) * 0.5;
        const bx = (b.x1 + b.x2) * 0.5;
        const by = (b.y1 + b.y2) * 0.5;
        const refSize = Math.min(
          Math.max(0.02, a.x2 - a.x1),
          Math.max(0.02, a.y2 - a.y1),
          Math.max(0.02, b.x2 - b.x1),
          Math.max(0.02, b.y2 - b.y1)
        );
        return Math.hypot(ax - bx, ay - by) < refSize * 0.72;
      };
      // 古いロスト中IDがアクティブな新IDと同じ顔を保持している場合は表示バーのみ隠す（内部保持は継続）
      return list.filter(item => {
        if (!item || !item.isStale || !item.faceBox) return true;
        return !actives.some(act => isSameFace(item.faceBox, act.faceBox));
      });
    },
    fovZoomRatio() {
      const fov = Math.max(5, Math.min(175, Number(this.currentFov) || this.baseFov));
      const baseTan = Math.tan((this.baseFov * Math.PI) / 360);
      const curTan = Math.tan((fov * Math.PI) / 360);
      return baseTan / curTan;
    },
    distZoomRatio() {
      return 1100 / (1000 + Math.max(10, Number(this.currentDistance) || 100));
    },
    totalZoomRatio() {
      return this.fovZoomRatio * this.distZoomRatio;
    },
    totalZoomLabel() {
      return `${this.totalZoomRatio.toFixed(2)}x`;
    },
    videoEnhanceStyle() {
      if (!this.isAutoEnhance) return {};
      return {
        filter: `brightness(${this.enhanceBrightness.toFixed(3)}) contrast(${this.enhanceContrast.toFixed(3)})`
      };
    },
    crowdedTrackCount() {
      return this.detTracks.filter(t => t && t.isCrowded).length;
    },
    funTrackingDocks() {
      if (this.doubleAngle) {
        return [
          { side: 'left', pane: 'left', label: '左' },
          { side: 'right', pane: 'right', label: '右' }
        ];
      }
      return [{ side: 'right', pane: 'left', label: '' }];
    },
    activePaneTrackMode() {
      const pk = this.doubleAngle ? this.activePane : 'left';
      return (this.paneTrackMode && this.paneTrackMode[pk]) || 'body';
    }
  },
  mounted() {
    this.detExtractor = null;
    this.personDetector = null;
    this.motTracker = null;
    const initialSceneKey = this.file ? String(this.file.scene_id != null ? this.file.scene_id : this.file.id) : 'default';
    this.sceneAdaptedGallery = new Map();
    this.paneTargets = {
      left: new TargetManager({
        adaptiveLearningEnabled: this.adaptiveFaceLearning,
        lostHoldMs: this.trackLostHoldSec * 1000,
        sceneKey: initialSceneKey,
        adaptedGallery: this.sceneAdaptedGallery
      }),
      right: new TargetManager({
        adaptiveLearningEnabled: this.adaptiveFaceLearning,
        lostHoldMs: this.trackLostHoldSec * 1000,
        sceneKey: initialSceneKey,
        adaptedGallery: this.sceneAdaptedGallery
      })
    };
    this.paneCamCtrl = {
      left: new CameraController({ minFov: this.minFov, maxFov: this.maxFov }),
      right: new CameraController({ minFov: this.minFov, maxFov: this.maxFov })
    };
    this.paneTargetRegion = { left: null, right: null };
    this.paneTargetRegionTime = { left: 0, right: 0 };
    this.paneTrackZoomScale = { left: 1.0, right: 1.0 };
    this.paneFaceAnchor = { left: null, right: null };
    this.paneFaceAnchorBusy = { left: false, right: false };
    this.panePartEstimators = {
      left: new PartEstimator(),
      right: new PartEstimator()
    };
    this.panePartCache = { left: null, right: null };
    this.panePartBusy = { left: false, right: false };
    this.panePendingModeBoost = { left: 0, right: 0 };
    this.lastThumbAt = 0;
    this.lastAnimateAt = performance.now();
    this.lastDetRunAt = 0;
    this.detFpsTimes = [];
    this.detBusy = false;
    this.isComponentDestroyed = false;
    this.initThree();
    if (this.file) {
      this.updateVideoSource(this.file);
    }
    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(this.$el);
    window.addEventListener("resize", this.handleResize);
    const container = this.$el.querySelector(".vr-canvas-container");
    if (container) {
      container.addEventListener("wheel", this.onDocumentMouseWheel, { passive: false, capture: true });
    }
    if (this.isAutoEnhance) {
      this.startAutoEnhanceLoop();
    }
  },
  beforeDestroy() {
    this.isComponentDestroyed = true;
    this.stopPersonDetection(true);
    this.stopAutoEnhanceLoop();
    window.removeEventListener("resize", this.handleResize);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    const container = this.$el.querySelector(".vr-canvas-container");
    if (container) {
      container.removeEventListener('wheel', this.onDocumentMouseWheel, { capture: true });
    }
    this.dispose();
  },
  methods: {
    dispose() {
      cancelAnimationFrame(this.vr.animationId);
      const video = this.$refs.vrVideo;
      if (video && this.vr.videoFrameCallbackId != null && typeof video.cancelVideoFrameCallback === 'function') {
        try { video.cancelVideoFrameCallback(this.vr.videoFrameCallbackId); } catch (e) {}
        this.vr.videoFrameCallbackId = null;
      }
      this.stopSplitResize();
      if (this.vr.controls) {
        this.vr.controls.dispose();
      }
      if (this.vr.controlsRight) {
        this.vr.controlsRight.dispose();
      }
      if (this.vr.renderer) {
        this.vr.renderer.dispose();
        this.vr.renderer.forceContextLoss();
      }
      if (this.vr.frontMesh) {
        this.vr.frontMesh.geometry.dispose();
        this.vr.frontMesh.material.dispose();
      }
      if (this.vr.rearMesh) {
        this.vr.rearMesh.geometry.dispose();
        this.vr.rearMesh.material.dispose();
      }
    },
    
    /**
     * 指定した時間（秒）にシークする
     * @param {number} time - 秒数
     */
    seekTo(time) {
      const video = this.$refs.vrVideo;
      if (video) {
        video.currentTime = time;
        
        this.needsUpdate = true;
      }
    },

    initThree() {
      const canvas = this.$refs.vrCanvas;
      this.initBaseScene(canvas);
      this.initControls(canvas);
      this.initVRMesh();
      this.handleResize();
      this.isReady = true;
      this.animate();
    },

    initBaseScene(canvas) {
      // this.vr.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
      this.vr.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false, // ここをfalseにする
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
        precision: 'mediump' // 'highp'（高精度）から'mediump'（中精度）へ下げる
      });
      this.vr.renderer.sortObjects = false;

      //this.vr.renderer.setPixelRatio(window.devicePixelRatio);
      this.vr.renderer.setPixelRatio(1.0);
      this.vr.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.vr.scene = new THREE.Scene();
      this.vr.camera = new THREE.PerspectiveCamera(this.correctedFov, 1, 1, 20000);
      this.vr.camera.position.set(100, 0, 0);
      this.vr.camera.lookAt(0, 0, 0);
      this.vr.cameraRight = new THREE.PerspectiveCamera(this.correctedFov, 1, 1, 20000);
      this.vr.cameraRight.position.set(100, 0, 0);
      this.vr.cameraRight.lookAt(0, 0, 0);
    },

    setupOrbitControls(controls) {
      controls.rotateSpeed = -0.5;
      controls.enablePan = false;
      controls.enableDamping = true;
      controls.dampingFactor = 0.05;
      controls.target.set(0, 0, 0);
      controls.enableZoom = true;
      controls.zoomSpeed = 2.0;
      controls.addEventListener('change', () => {
        this.needsUpdate = true;
      });
    },

    initControls(canvas) {
      const leftDom = this.$refs.leftPaneOverlay || canvas;
      const rightDom = this.$refs.rightPaneOverlay || canvas;
      this.vr.controls = new OrbitControls(this.vr.camera, leftDom);
      this.setupOrbitControls(this.vr.controls);
      this.vr.controlsRight = new OrbitControls(this.vr.cameraRight, rightDom);
      this.setupOrbitControls(this.vr.controlsRight);

      // 標準のズーム（前後移動）の設定
      this.updateControlsDistanceLimits();
    },
    getActiveCamera() {
      if (this.doubleAngle && this.activePane === 'right' && this.vr.cameraRight) {
        return this.vr.cameraRight;
      }
      return this.vr.camera;
    },
    getActiveControls() {
      if (this.doubleAngle && this.activePane === 'right' && this.vr.controlsRight) {
        return this.vr.controlsRight;
      }
      return this.vr.controls;
    },
    setActivePane(pane) {
      this.activePane = pane === 'right' && this.doubleAngle ? 'right' : 'left';
      const cam = this.getActiveCamera();
      const ctrl = this.getActiveControls();
      if (cam) {
        this.currentFov = cam.fov;
      }
      if (cam && ctrl) {
        this.currentDistance = Math.round(cam.position.distanceTo(ctrl.target));
      }
    },
    startSplitResize(event) {
      if (event && event.button !== undefined && event.button !== 0) return;
      if (!this.$refs.vrInteractionLayer) return;
      this.stopSplitResize();
      this.isResizingSplit = true;
      window.addEventListener('pointermove', this.onSplitResizeMove, true);
      window.addEventListener('pointerup', this.stopSplitResize, true);
      window.addEventListener('pointercancel', this.stopSplitResize, true);
      window.addEventListener('mouseup', this.stopSplitResize, true);
      window.addEventListener('blur', this.stopSplitResize);
    },
    onSplitResizeMove(event) {
      if (!this.isResizingSplit) return;
      if (event && typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
        this.stopSplitResize();
        return;
      }
      const layer = this.$refs.vrInteractionLayer;
      if (!layer) return;
      const rect = layer.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((event.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(85, Math.max(15, Math.round(pct * 10) / 10));
      this.$emit('update:doubleAngleLeftRatio', clamped);
      this.needsUpdate = true;
    },
    stopSplitResize() {
      if (this.isResizingSplit) {
        this.isResizingSplit = false;
      }
      window.removeEventListener('pointermove', this.onSplitResizeMove, true);
      window.removeEventListener('pointerup', this.stopSplitResize, true);
      window.removeEventListener('pointercancel', this.stopSplitResize, true);
      window.removeEventListener('mouseup', this.stopSplitResize, true);
      window.removeEventListener('blur', this.stopSplitResize);
    },
    resetSplitRatio() {
      this.$emit('update:doubleAngleLeftRatio', 30);
      this.needsUpdate = true;
    },
    updateControlsDistanceLimits(forceDefault = false) {
      if (forceDefault || !this.hasCustomDistLimits) {
        this.tuningMinDist = this.isDistortionCorrected ? 10 : 83;
        this.tuningMaxDist = 1200;
      }
      ;[this.vr.controls, this.vr.controlsRight].forEach(ctrl => {
        if (!ctrl) return;
        ctrl.minDistance = this.tuningMinDist;
        ctrl.maxDistance = this.tuningMaxDist;
      });
    },
    toggleZoomTuningMode() {
      this.isZoomTuningMode = !this.isZoomTuningMode;
      const cam = this.getActiveCamera();
      const ctrl = this.getActiveControls();
      if (this.isZoomTuningMode && cam && ctrl) {
        this.currentFov = cam.fov;
        this.currentDistance = Math.round(cam.position.distanceTo(ctrl.target));
      }
      this.handleMouseMove();
    },
    onTuningFovInput(val) {
      const cam = this.getActiveCamera();
      if (!cam) return;
      const clamped = Math.max(this.minFov, Math.min(this.maxFov, Number(val) || this.baseFov));
      cam.fov = clamped;
      cam.updateProjectionMatrix();
      this.currentFov = clamped;
      this.needsUpdate = true;
    },
    setCameraDistance(newDist) {
      const cam = this.getActiveCamera();
      const ctrl = this.getActiveControls();
      if (!cam || !ctrl) return;
      const minD = Math.max(10, Number(this.tuningMinDist) || 10);
      const maxD = Math.max(minD + 10, Number(this.tuningMaxDist) || 1200);
      const clamped = Math.max(minD, Math.min(maxD, Number(newDist) || 100));
      const dir = new THREE.Vector3().subVectors(cam.position, ctrl.target);
      if (dir.lengthSq() < 1e-6) {
        dir.set(1, 0, 0);
      }
      dir.normalize().multiplyScalar(clamped);
      cam.position.copy(ctrl.target).add(dir);
      ctrl.update();
      this.currentDistance = Math.round(clamped);
      this.needsUpdate = true;
    },
    applyTuningLimits() {
      const minD = Math.max(10, Number(this.tuningMinDist) || 10);
      const maxD = Math.max(minD + 10, Number(this.tuningMaxDist) || 1200);
      this.tuningMinDist = minD;
      this.tuningMaxDist = maxD;
      const minF = Math.max(5, Math.min(165, Number(this.minFov) || 15));
      const maxF = Math.max(minF + 5, Math.min(175, Number(this.maxFov) || 100));
      this.minFov = minF;
      this.maxFov = maxF;
      ;[this.vr.controls, this.vr.controlsRight].forEach(ctrl => {
        if (!ctrl) return;
        ctrl.minDistance = minD;
        ctrl.maxDistance = maxD;
        ctrl.update();
      });
      if (this.currentDistance < minD || this.currentDistance > maxD) {
        this.setCameraDistance(this.currentDistance);
      }
      if (this.currentFov < minF || this.currentFov > maxF) {
        this.onTuningFovInput(this.currentFov);
      }
      this.hasCustomDistLimits = true;
      this.saveZoomTuningSettings();
      this.needsUpdate = true;
    },
    resetZoomTuning() {
      this.minFov = 15;
      this.maxFov = 100;
      this.tuningMinDist = 10;
      this.tuningMaxDist = 1200;
      this.hasCustomDistLimits = false;
      this.isFovZoomMode = false;
      this.saveZoomTuningSettings();
      this.onRecenter();
      this.updateControlsDistanceLimits(true);
      this.currentDistance = 100;
      this.needsUpdate = true;
    },
    saveZoomTuningSettings() {
      try {
        localStorage.setItem(ZOOM_TUNING_SETTINGS_STORAGE_KEY, JSON.stringify({
          minFov: this.minFov,
          maxFov: this.maxFov,
          tuningMinDist: this.tuningMinDist,
          tuningMaxDist: this.tuningMaxDist
        }));
      } catch (e) {
        // ignore storage errors
      }
    },
    saveTrackTuningSettings() {
      try {
        localStorage.setItem(TRACK_TUNING_SETTINGS_STORAGE_KEY, JSON.stringify({
          trackDirSpeed: this.trackDirSpeed,
          trackZoomSpeed: this.trackZoomSpeed,
          trackZoomDeadband: this.trackZoomDeadband,
          trackPosDeadband: this.trackPosDeadband,
          trackLostHoldSec: this.trackLostHoldSec,
          adaptiveFaceLearning: this.adaptiveFaceLearning
        }));
      } catch (e) {
        // ignore storage errors
      }
    },
    onTrackLostHoldSecInput() {
      const ms = Math.max(1000, Math.min(15000, (Number(this.trackLostHoldSec) || 3.5) * 1000));
      if (this.paneTargets) {
        this.paneTargets.left.setLostHoldMs(ms);
        this.paneTargets.right.setLostHoldMs(ms);
      }
      this.saveTrackTuningSettings();
    },
    toggleAdaptiveFaceLearning() {
      this.adaptiveFaceLearning = !this.adaptiveFaceLearning;
      if (this.paneTargets) {
        this.paneTargets.left.setAdaptiveLearningEnabled(this.adaptiveFaceLearning);
        this.paneTargets.right.setAdaptiveLearningEnabled(this.adaptiveFaceLearning);
      }
      this.saveTrackTuningSettings();
      this.syncAdaptedCounts();
    },
    resetSceneAdaptedFaces() {
      if (this.paneTargets) {
        this.paneTargets.left.clearAdaptedForScene();
      }
      this.syncAdaptedCounts();
    },
    syncAdaptedCounts() {
      if (!this.paneTargets) {
        this.activeAdaptedCount = 0;
        this.activeSceneAdaptedTotal = 0;
        return;
      }
      const pk = this.doubleAngle ? this.activePane : 'left';
      const tm = this.paneTargets[pk];
      this.activeAdaptedCount = tm ? tm.getAdaptedCount() : 0;
      const prefix = `${tm ? tm.sceneKey : 'default'}::`;
      let total = 0;
      if (this.sceneAdaptedGallery) {
        for (const [k, list] of this.sceneAdaptedGallery.entries()) {
          if (k.startsWith(prefix) && Array.isArray(list)) total += list.length;
        }
      }
      this.activeSceneAdaptedTotal = total;
    },
    speedToSlider(val) {
      const clamped = Math.max(TRACK_SPEED_MIN, Math.min(TRACK_SPEED_MAX, Number(val) || TRACK_SPEED_MIN));
      const ratio = TRACK_SPEED_MAX / TRACK_SPEED_MIN;
      const t = Math.log(clamped / TRACK_SPEED_MIN) / Math.log(ratio);
      return Math.max(1, Math.min(20, Math.round(1 + t * 19)));
    },
    sliderToSpeed(sliderVal) {
      const level = Math.max(1, Math.min(20, Number(sliderVal) || 1));
      const t = (level - 1) / 19;
      const ratio = TRACK_SPEED_MAX / TRACK_SPEED_MIN;
      const v = TRACK_SPEED_MIN * Math.pow(ratio, t);
      return Math.round(v * 10000) / 10000;
    },
    onTrackDirSpeedSlider(sliderVal) {
      this.trackDirSpeed = this.sliderToSpeed(sliderVal);
      this.saveTrackTuningSettings();
    },
    onTrackZoomSpeedSlider(sliderVal) {
      this.trackZoomSpeed = this.sliderToSpeed(sliderVal);
      this.saveTrackTuningSettings();
    },
    resetTrackTuning() {
      this.trackDirSpeed = 0.008;
      this.trackZoomSpeed = 0.006;
      this.trackZoomDeadband = 8;
      this.trackPosDeadband = 2.5;
      this.trackLostHoldSec = 3.5;
      if (this.paneTargets) {
        this.paneTargets.left.setLostHoldMs(3500);
        this.paneTargets.right.setLostHoldMs(3500);
      }
      this.modeFillRatios = { ...DEFAULT_MODE_FILL_RATIOS };
      this.saveTrackTuningSettings();
      this.saveModeFillRatios();
      ['left', 'right'].forEach(pk => {
        if (this.paneCamCtrl && this.paneCamCtrl[pk]) {
          this.paneCamCtrl[pk].stableBaseFov = null;
        }
      });
    },
    getFunModeLabel(mode) {
      return FUN_MODE_LABELS[mode] || '全身';
    },
    getPaneFillRatio(paneKey) {
      const mode = (this.paneTrackMode && this.paneTrackMode[paneKey]) || 'body';
      const val = this.modeFillRatios && this.modeFillRatios[mode];
      return typeof val === 'number' && Number.isFinite(val) ? val : this.funDefaultFillRatio;
    },
    saveModeFillRatios() {
      try {
        localStorage.setItem(MODE_FILL_RATIOS_STORAGE_KEY, JSON.stringify(this.modeFillRatios));
      } catch (e) {
        // ignore storage errors
      }
    },
    onModeFillRatioInput(mode, rawVal) {
      const val = Math.max(0.25, Math.min(1.80, Number(rawVal) || 0.85));
      this.$set(this.modeFillRatios, mode, val);
      this.saveModeFillRatios();
      // 対象モードで追従中のペインへ即座にズーム反映
      ['left', 'right'].forEach(pk => {
        if (this.paneTrackMode[pk] === mode && this.paneCamCtrl && this.paneCamCtrl[pk]) {
          this.paneCamCtrl[pk].stableBaseFov = null;
          const cam = pk === 'right' ? this.vr.cameraRight : this.vr.camera;
          const ctrl = pk === 'right' ? this.vr.controlsRight : this.vr.controls;
          const region = this.paneTargetRegion && this.paneTargetRegion[pk];
          const video = this.$refs.vrVideo;
          if (cam && ctrl && region && this.paneTargets && this.paneTargets[pk] && this.paneTargets[pk].state === TRACK_STATE.TRACKING) {
            this.syncCameraControllerTuning(this.paneCamCtrl[pk]);
            const zScale = (this.paneTrackZoomScale && this.paneTrackZoomScale[pk]) || 1.0;
            this.paneCamCtrl[pk].updateTarget(region, this.paneTargetRegionTime[pk], video ? (video.currentTime || 0) : 0, cam, ctrl, this.vrProjectionMode, val, zScale);
            this.paneCamCtrl[pk].applySmoothing(cam, ctrl, 0.016, true);
            if (pk === (this.doubleAngle ? this.activePane : 'left')) {
              this.currentFov = cam.fov;
              this.currentDistance = Math.round(cam.position.distanceTo(ctrl.target));
            }
          }
        }
      });
      this.needsUpdate = true;
    },
    selectFunTrackMode(mode, paneOverride = null) {
      const pk = paneOverride || (this.doubleAngle ? this.activePane : 'left');
      if (this.doubleAngle) this.activePane = pk;
      if (!FUN_TRACK_MODES.includes(mode)) return;

      // シングルアングル時に同一モードを再クリックしたら DET OFF
      if (this.isPersonDetEnabled && !this.doubleAngle && this.paneTrackMode[pk] === mode) {
        this.togglePersonDetection();
        return;
      }

      this.$set(this.paneTrackMode, pk, mode);
      if (this.paneTrackZoomScale) this.paneTrackZoomScale[pk] = 1.0;

      if (!this.isPersonDetEnabled) {
        if (this.paneCamCtrl && this.paneCamCtrl[pk]) {
          this.paneCamCtrl[pk].triggerModeSwitchBoost(500);
        }
        this.togglePersonDetection();
      } else {
        // 既に追従対象が確定している場合:
        // ・全身モード、または共通キャッシュに有効な実部位が既にある場合（例: 顔↔口）は即座にブースト移行
        // ・実部位が未取得の場合は仮フォールバックへの先走りズームを防ぎ、実部位取得完了時に1回だけブースト移行
        const tm = this.paneTargets && this.paneTargets[pk];
        const tr = (tm && tm.targetTrackId != null)
          ? (this.detTracks.find(t => t.id === tm.targetTrackId) || null)
          : null;
        const nowMs = performance.now();
        const video = this.$refs.vrVideo;
        const hasFreshPart = Boolean(tr && this.hasValidPartForMode(this.panePartCache && this.panePartCache[pk], tr.id, mode, nowMs, 2000));

        if (!tr || mode === 'body' || hasFreshPart) {
          if (this.panePendingModeBoost) this.panePendingModeBoost[pk] = 0;
          if (this.paneCamCtrl && this.paneCamCtrl[pk]) {
            this.paneCamCtrl[pk].triggerModeSwitchBoost(500);
          }
          if (tr) {
            this.paneTargetRegion[pk] = this.computePaneTargetRegion(pk, tr, nowMs);
            if (video && mode !== 'body') this.updatePanePartEstimate(video, pk, tr, nowMs, true);
          }
        } else {
          if (!this.panePendingModeBoost) this.panePendingModeBoost = { left: 0, right: 0 };
          this.panePendingModeBoost[pk] = nowMs;
          if (video) this.updatePanePartEstimate(video, pk, tr, nowMs, true);
        }
      }
      this.needsUpdate = true;
      this.handleMouseMove();
    },
    onFunTrackDockWheel(event, paneOverride = null) {
      const pk = paneOverride || (this.doubleAngle ? this.activePane : 'left');
      const curMode = (this.paneTrackMode && this.paneTrackMode[pk]) || 'body';
      const idx = FUN_TRACK_MODES.indexOf(curMode);
      const step = event.deltaY > 0 ? 1 : -1;
      const nextIdx = (idx + step + FUN_TRACK_MODES.length) % FUN_TRACK_MODES.length;
      this.selectFunTrackMode(FUN_TRACK_MODES[nextIdx], pk);
    },
    syncCameraControllerTuning(cc) {
      if (!cc) return;
      cc.minFov = this.minFov;
      cc.maxFov = this.maxFov;
      cc.baseFov = this.correctedFov;
      cc.minDist = this.tuningMinDist;
      cc.maxDist = this.tuningMaxDist;
      cc.dirSmooth = this.trackDirSpeed;
      cc.distSmooth = this.trackZoomSpeed;
      cc.fovSmooth = this.trackZoomSpeed;
      cc.zoomTriggerRatio = this.trackZoomDeadband / 100;
      cc.zoomSettleRatio = (this.trackZoomDeadband / 100) * 0.3;
      cc.posDeadbandDeg = this.trackPosDeadband;
    },
    initVRMesh() {
      const video = this.$refs.vrVideo;
      if (!video) return;
      
      // 1. テクスチャの設定（以前のコードの設定を継承）
      const texture = new THREE.VideoTexture(video);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false; // ミップマップ生成をオフにしてメモリ節約

      this.vr.videoTexture = texture;

      const material = new THREE.MeshBasicMaterial({ map: texture });
      const enhanceUniforms = {
        uEnhanceEnabled: { value: this.isAutoEnhance ? 1.0 : 0.0 },
        uBrightness: { value: 1.0 },
        uContrast: { value: 1.0 },
        uHighlightCompress: { value: 0.0 },
        uFillBlackMask: { value: this.isRearVisible ? 1.0 : 0.0 },
        uLensMaskW: { value: 0.0 },
        uLensMaskH: { value: 0.42 },
        uLensMaskCy: { value: 0.5 }
      };
      this.vr.enhanceUniforms = enhanceUniforms;
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uEnhanceEnabled = enhanceUniforms.uEnhanceEnabled;
        shader.uniforms.uBrightness = enhanceUniforms.uBrightness;
        shader.uniforms.uContrast = enhanceUniforms.uContrast;
        shader.uniforms.uHighlightCompress = enhanceUniforms.uHighlightCompress;
        shader.uniforms.uFillBlackMask = enhanceUniforms.uFillBlackMask;
        shader.uniforms.uLensMaskW = enhanceUniforms.uLensMaskW;
        shader.uniforms.uLensMaskH = enhanceUniforms.uLensMaskH;
        shader.uniforms.uLensMaskCy = enhanceUniforms.uLensMaskCy;
        shader.fragmentShader =
          'uniform float uEnhanceEnabled;\n' +
          'uniform float uBrightness;\n' +
          'uniform float uContrast;\n' +
          'uniform float uHighlightCompress;\n' +
          'uniform float uFillBlackMask;\n' +
          'uniform float uLensMaskW;\n' +
          'uniform float uLensMaskH;\n' +
          'uniform float uLensMaskCy;\n' +
          shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `
          #ifdef USE_MAP
          if (uFillBlackMask > 0.5 && uLensMaskW > 0.005) {
            float eyeU = vMapUv.x * 2.0;
            float edgeDist = min(eyeU, 1.0 - eyeU);
            float nv = (vMapUv.y - uLensMaskCy) / max(uLensMaskH, 0.15);
            if (abs(nv) < 1.02 && edgeDist < uLensMaskW + 0.010) {
              // 動画からフィット済みの半円弧 validDist(v) に沿って境界を処理し、有効映像側のぼかし幅を最小限に抑える
              float invH = 1.0 / max(uLensMaskH, 0.15);
              float validDist = uLensMaskW * sqrt(max(0.0, 1.0 - nv * nv));
              float rimMargin = 0.0010;
              float feather = 0.0055;
              if (edgeDist < validDist + rimMargin + feather) {
                float dirSign = (eyeU < 0.5) ? 1.0 : -1.0;
                float borderEyeU = (eyeU < 0.5) ? 0.0002 : 0.9998;
                // 境界の傾き不連続を抑える滑らかなフェザリング（有効映像側への侵入は最小限）
                float aLinear = 1.0 - smoothstep(validDist + rimMargin, validDist + rimMargin + feather, edgeDist);
                float fillAlpha = aLinear * aLinear * (3.0 - 2.0 * aLinear);
                float depthRatio = clamp((validDist - edgeDist) / max(validDist, 0.01), 0.0, 1.0);
                // 境界直後は元色を忠実に維持しつつ、同色領域（白い壁等）への異色滲み・ひし形ゴーストをバイラテラル重みで防ぐ
                float blurT = smoothstep(0.0, 0.90, depthRatio);
                float edgeGap = mix(0.0018, 0.0055, blurT);
                float radiusU = mix(0.0020, 0.032, blurT);
                float radiusV = mix(0.0040, 0.042, blurT);
                float anchorU = clamp(borderEyeU + dirSign * (validDist + edgeGap), 0.005, 0.995);
                vec3 anchorCol = texture2D(map, vec2(anchorU * 0.5, vMapUv.y)).rgb;
                float anchorMax = max(anchorCol.r, max(anchorCol.g, anchorCol.b));
                if (anchorMax < 0.04) {
                  float altU = clamp(borderEyeU + dirSign * (validDist + edgeGap + 0.006), 0.005, 0.995);
                  anchorCol = texture2D(map, vec2(altU * 0.5, vMapUv.y)).rgb;
                }
                vec3 sharpAccum = vec3(0.0);
                float sharpW = 0.0;
                vec3 softAccum = vec3(0.0);
                float softW = 0.0;
                float minRowLuma = 10.0;
                float maxRowLuma = -1.0;
                // 5x5 バイラテラル2Dガウスぼかし（基準色 anchorCol と大きく異なる上下の別物体を除外して水平境界を維持）
                for (int iy = -2; iy <= 2; iy++) {
                  float fiy = float(iy);
                  float dyNorm = fiy * 0.5;
                  float sV = clamp(vMapUv.y + dyNorm * radiusV, 0.005, 0.995);
                  float sNv = (sV - uLensMaskCy) * invH;
                  float sValidDist = (abs(sNv) < 1.0) ? (uLensMaskW * sqrt(max(0.0, 1.0 - sNv * sNv))) : 0.0;
                  float wySharp = exp(-8.5 * dyNorm * dyNorm);
                  float wySoft = exp(-0.85 * dyNorm * dyNorm);
                  float rowLumaSum = 0.0;
                  float rowWSum = 0.0;
                  for (int ix = 0; ix < 5; ix++) {
                    float fix = float(ix) * 0.25;
                    float dxNorm = fix - 0.5;
                    float sEyeU = clamp(borderEyeU + dirSign * (sValidDist + edgeGap + fix * radiusU), 0.005, 0.995);
                    vec3 sCol = texture2D(map, vec2(sEyeU * 0.5, sV)).rgb;
                    float sMax = max(sCol.r, max(sCol.g, sCol.b));
                    float sLuma = dot(sCol, vec3(0.299, 0.587, 0.114));
                    // 同一行の基準色との色差が大きい画素（白壁に対する茶木目など）は重みを急減させ、模様の飛び込みを防止
                    vec3 cDiff = sCol - anchorCol;
                    float rangeW = exp(-dot(cDiff, cDiff) * 22.0);
                    float validW = mix(smoothstep(0.008, 0.032, sMax), smoothstep(0.025, 0.065, sMax), blurT);
                    float safeValidW = max(0.002, validW * rangeW);
                    float wxSharp = exp(-4.5 * dxNorm * dxNorm);
                    float wxSoft = exp(-0.85 * dxNorm * dxNorm);
                    float ws = wxSharp * wySharp * safeValidW;
                    float wb = wxSoft * wySoft * safeValidW;
                    // リニア近似（二乗平均）でハイライトの白浮き・ぎらつきを防止
                    vec3 sLin = sCol * sCol;
                    sharpAccum += sLin * ws;
                    sharpW += ws;
                    softAccum += sLin * wb;
                    softW += wb;
                    rowLumaSum += sLuma * safeValidW;
                    rowWSum += safeValidW;
                  }
                  if (rowWSum > 0.01) {
                    float rLuma = rowLumaSum / rowWSum;
                    minRowLuma = min(minRowLuma, rLuma);
                    maxRowLuma = max(maxRowLuma, rLuma);
                  }
                }
                if (sharpW > 0.0005 && softW > 0.0005) {
                  vec3 sharpCol = sqrt(max(vec3(0.0), sharpAccum / sharpW));
                  vec3 softCol = sqrt(max(vec3(0.0), softAccum / softW));
                  // 同色領域内での輝度変化が大きい場合のみ強めのぼかしへ滑らかに移行（白壁はほぼべた塗りのまま維持）
                  float edgeEnergy = (maxRowLuma >= minRowLuma) ? (maxRowLuma - minRowLuma) : 0.0;
                  float blurMix = smoothstep(0.08, 0.28, edgeEnergy) * smoothstep(0.0, 0.22, depthRatio);
                  vec3 fillCol = mix(sharpCol, softCol, blurMix);
                  gl_FragColor.rgb = mix(gl_FragColor.rgb, fillCol, fillAlpha);
                }
              }
            }
          }
          #endif
          if (uEnhanceEnabled > 0.5) {
            vec3 ec = gl_FragColor.rgb * uBrightness;
            if (uHighlightCompress > 0.001) {
              ec = ec / (vec3(1.0) + uHighlightCompress * max(ec - vec3(0.55), vec3(0.0)));
            }
            ec = (ec - 0.5) * uContrast + 0.5;
            gl_FragColor.rgb = clamp(ec, 0.0, 1.0);
          }
          #include <dithering_fragment>
          `
        );
      };

      // --- 前面メッシュ (Front) ---
      const frontGeom = new THREE.SphereGeometry(1000, 64, 48, Math.PI / 2, Math.PI);
      frontGeom.scale(-1, 1, 1);
      frontGeom.userData.baseUv = new Float32Array(frontGeom.attributes.uv.array);
      frontGeom.userData.isMirrored = false;

      this.vr.frontMesh = new THREE.Mesh(frontGeom, material);
      // rotation.y を 0（または消去）にすることで、デフォルトのカメラ正面と一致させます
      this.vr.frontMesh.rotation.y = 0; 
      this.vr.scene.add(this.vr.frontMesh);

      // --- 背面メッシュ (Rear) ---
      const rearGeom = new THREE.SphereGeometry(1000, 64, 48, (-1) * Math.PI / 2, Math.PI);
      rearGeom.scale(-1, 1, 1);
      rearGeom.userData.baseUv = new Float32Array(rearGeom.attributes.uv.array);
      rearGeom.userData.isMirrored = true;

      this.vr.rearMesh = new THREE.Mesh(rearGeom, material);
      this.vr.rearMesh.rotation.y = 0;
      this.vr.rearMesh.visible = this.isRearVisible;
      this.vr.scene.add(this.vr.rearMesh);

      this.vr.commonMaterial = material;
      this.applyVrProjectionUVs(this.vrProjectionMode);
      this.startVideoFrameWatcher();
    },

    applyGeometryProjectionUV (geometry, projectionMode) {
      if (!geometry || !geometry.attributes || !geometry.attributes.uv) return;
      const uvs = geometry.attributes.uv;
      const baseUv = geometry.userData && geometry.userData.baseUv;
      const isMirrored = Boolean(geometry.userData && geometry.userData.isMirrored);

      if (projectionMode === 'fisheye190') {
        const pos = geometry.attributes.position;
        const halfFovRad = (190 * Math.PI / 180) / 2;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const y = pos.getY(i);
          const z = pos.getZ(i);
          const r = Math.hypot(x, y, z) || 1;
          // カメラ正面方向 (-1, 0, 0) を基準とし、背面メッシュは +X 対称にミラー
          const dx = isMirrored ? (x / r) : (-x / r);
          const dy = y / r;
          const dz = -z / r;
          const theta = Math.acos(Math.max(-1, Math.min(1, dx)));
          const rho = Math.min(1.0, theta / halfFovRad);
          const len2d = Math.hypot(dz, dy);
          const nx = len2d > 1e-6 ? (dz / len2d) : 0;
          const ny = len2d > 1e-6 ? (dy / len2d) : 0;
          const eyeU = Math.max(0, Math.min(1, 0.5 + 0.5 * rho * nx));
          const eyeV = Math.max(0, Math.min(1, 0.5 + 0.5 * rho * ny));
          const targetU = isMirrored ? (1.0 - eyeU) : eyeU;
          uvs.setXY(i, targetU * 0.5, eyeV);
        }
      } else if (baseUv) {
        for (let i = 0; i < uvs.count; i++) {
          const u = baseUv[i * 2];
          const v = baseUv[i * 2 + 1];
          const targetU = isMirrored ? (1.0 - u) : u;
          uvs.setXY(i, targetU * 0.5, v);
        }
      }
      uvs.needsUpdate = true;
    },

    applyVrProjectionUVs (projectionMode) {
      if (!this.vr) return;
      this.applyGeometryProjectionUV(this.vr.frontMesh && this.vr.frontMesh.geometry, projectionMode);
      this.applyGeometryProjectionUV(this.vr.rearMesh && this.vr.rearMesh.geometry, projectionMode);
      this.needsUpdate = true;
    },

    startVideoFrameWatcher() {
      const video = this.$refs.vrVideo;
      if (!video || typeof video.requestVideoFrameCallback !== 'function') return;
      if (this.vr.videoFrameCallbackId != null) {
        try { video.cancelVideoFrameCallback(this.vr.videoFrameCallbackId); } catch (e) {}
        this.vr.videoFrameCallbackId = null;
      }
      const onVideoFrame = () => {
        this.vr.hasNewVideoFrame = true;
        const v = this.$refs.vrVideo;
        if (v && typeof v.requestVideoFrameCallback === 'function') {
          this.vr.videoFrameCallbackId = v.requestVideoFrameCallback(onVideoFrame);
        } else {
          this.vr.videoFrameCallbackId = null;
        }
      };
      this.vr.videoFrameCallbackId = video.requestVideoFrameCallback(onVideoFrame);
    },

    updateVideoSource(file) {
      const video = this.$refs.vrVideo;
      if (!video || !file) return;

      this.isBuffering = false;
      this.autoEnhanceTimeline = null;
      this._spriteImage = null;
      this.lensMaskCalibrated = false;
      this.lensMaskCalibBusy = false;
      this.lastLensMaskCalibAt = 0;
      this._lensMaskSamples = [];
      this._lensMaskSkipCount = 0;
      if (this.vr && this.vr.enhanceUniforms) {
        if (this.vr.enhanceUniforms.uLensMaskW) this.vr.enhanceUniforms.uLensMaskW.value = 0.0;
        if (this.vr.enhanceUniforms.uLensMaskH) this.vr.enhanceUniforms.uLensMaskH.value = 0.42;
        if (this.vr.enhanceUniforms.uLensMaskCy) this.vr.enhanceUniforms.uLensMaskCy.value = 0.5;
      }
      // projection に応じて初期モードを自動判定
      this.viewMode = file.projection === 'flat' ? 'flat' : 'vr';
      this.vrProjectionMode = (file.projection === 'fisheye190' || file.projection === 'fisheye')
        ? 'fisheye190'
        : '180_sbs';
      this.applyVrProjectionUVs(this.vrProjectionMode);

      // 1. スプライトパラメータを計算して保持
      this.updateSpriteParams(file);
      this.resetMotTracks();
      if (this.paneTargets) {
        const prevSceneKey = this.paneTargets.left.sceneKey;
        const nextSceneKey = String(file.scene_id != null ? file.scene_id : file.id);
        const isSameScene = prevSceneKey === nextSceneKey;
        this.paneTargets.left.setSceneKey(nextSceneKey);
        this.paneTargets.right.setSceneKey(nextSceneKey);
        if (isSameScene) {
          // 同一シーン内の動画切替: 追従対象（出演者ID・参照顔・学習済み顔）を維持して即座に再照合へ移行
          ;['left', 'right'].forEach(pk => {
            const tm = this.paneTargets[pk];
            if (!tm) return;
            tm.targetTrackId = null;
            tm.trackFaceStats.clear();
            tm.lastVerifyAt = 0;
            tm.lostSinceAt = 0;
            if (tm.refEmbeddings.length > 0) {
              tm.state = tm.isManualView ? TRACK_STATE.MANUAL_VIEW : TRACK_STATE.RECONFIRMING;
            }
          });
        } else {
          this.paneTargets.left.reset();
          this.paneTargets.right.reset();
        }
        this.syncAdaptedCounts();
        this.paneCamCtrl.left.reset();
        this.paneCamCtrl.right.reset();
        this.paneTargetRegion = { left: null, right: null };
        this.paneFaceAnchor = { left: null, right: null };
        this.panePartCache = { left: null, right: null };
        this.syncFunTrackingUi();
        if (!isSameScene && this.isPersonDetEnabled && Array.isArray(this.castActors) && this.castActors.length === 1) {
          this.selectFunCastActor(this.castActors[0]);
        }
      }

      // 2. 動画ソースの設定と再生
      video.src = `/api/dms/file/${file.id}?dnt=true`;
      video.load(); // ソース変更時は念のため明示的にロード
      if (!this.disableAutoplay) {
        video.play().catch(() => {
          console.log("Autoplay blocked or video not ready.");
        });
      }

      if (this.viewMode === 'vr') {
        this.$nextTick(() => this.handleResize());
      }
    },

    toggleViewMode() {
      this.viewMode = this.viewMode === 'vr' ? 'flat' : 'vr';
      if (this.viewMode === 'vr') {
        this.$nextTick(() => {
          this.handleResize();
        });
      }
      this.handleMouseMove();
    },

    toggleVrProjectionMode() {
      this.vrProjectionMode = this.vrProjectionMode === 'fisheye190' ? '180_sbs' : 'fisheye190';
      this.applyVrProjectionUVs(this.vrProjectionMode);
      this.handleMouseMove();
    },

    toggleAutoEnhance() {
      this.isAutoEnhance = !this.isAutoEnhance;
      try {
        localStorage.setItem('xbvr_vrplayer_auto_enhance', String(this.isAutoEnhance));
      } catch (e) {
        // ignore storage errors
      }
      if (this.vr && this.vr.enhanceUniforms) {
        this.vr.enhanceUniforms.uEnhanceEnabled.value = this.isAutoEnhance ? 1.0 : 0.0;
      }
      if (this.isAutoEnhance) {
        if (!this.autoEnhanceTimeline && this._spriteImage && this.spriteConfig) {
          this.buildAutoEnhanceTimelineFromSprite(this._spriteImage, this.spriteConfig);
        }
        this.startAutoEnhanceLoop();
        this.sampleAndUpdateAutoEnhance(true);
      } else {
        this.stopAutoEnhanceLoop();
        this.enhanceBrightness = 1.0;
        this.enhanceContrast = 1.0;
        this.enhanceHighlightCompress = 0.0;
        this.targetEnhanceBrightness = 1.0;
        this.targetEnhanceContrast = 1.0;
        this.targetEnhanceHighlightCompress = 0.0;
        this.syncEnhanceUniforms();
      }
      this.needsUpdate = true;
      this.handleMouseMove();
    },

    syncEnhanceUniforms() {
      if (!this.vr || !this.vr.enhanceUniforms) return;
      this.vr.enhanceUniforms.uBrightness.value = this.enhanceBrightness;
      this.vr.enhanceUniforms.uContrast.value = this.enhanceContrast;
      this.vr.enhanceUniforms.uHighlightCompress.value = this.enhanceHighlightCompress;
    },

    stepAutoEnhanceSmoothing() {
      if (!this.isAutoEnhance) return false;
      const alpha = 0.08;
      const db = this.targetEnhanceBrightness - this.enhanceBrightness;
      const dc = this.targetEnhanceContrast - this.enhanceContrast;
      const dh = this.targetEnhanceHighlightCompress - this.enhanceHighlightCompress;
      if (Math.abs(db) < 0.002 && Math.abs(dc) < 0.002 && Math.abs(dh) < 0.002) {
        return false;
      }
      this.enhanceBrightness += db * alpha;
      this.enhanceContrast += dc * alpha;
      this.enhanceHighlightCompress += dh * alpha;
      this.syncEnhanceUniforms();
      return true;
    },

    startAutoEnhanceLoop() {
      if (this.autoEnhanceTimer) return;
      // スプライトタイムラインがある場合は時刻参照のみ(負荷ゼロ)、無い場合のみ2500ms間隔で非同期サンプリング
      this.autoEnhanceTimer = setInterval(() => {
        if (this.autoEnhanceTimeline) {
          this.applyAutoEnhanceFromTimeline(false);
        } else {
          this.sampleAndUpdateAutoEnhance(false);
        }
      }, 1500);
    },

    stopAutoEnhanceLoop() {
      if (this.autoEnhanceTimer) {
        clearInterval(this.autoEnhanceTimer);
        this.autoEnhanceTimer = null;
      }
      this._autoEnhanceCanvas = null;
      this._autoEnhanceCtx = null;
      this._samplingInFlight = false;
      this._lastVideoSampleAt = 0;
    },

    computeAutoEnhanceFromImageData(data, startX, endX, startY, endY, strideWidth) {
      const hist = new Uint32Array(256);
      let sum = 0;
      let overexposedCount = 0;
      let total = 0;

      for (let y = startY; y < endY; y++) {
        const rowOffset = y * strideWidth;
        for (let x = startX; x < endX; x++) {
          const i = (rowOffset + x) * 4;
          const lum = Math.min(255, Math.max(0, Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])));
          hist[lum]++;
          sum += lum;
          if (lum >= 238) overexposedCount++;
          total++;
        }
      }

      if (total === 0) return null;
      const mean = sum / total;
      // 真っ暗(トランジション等)なフレームでは過剰補正しない
      if (mean < 8) return null;

      const overexposedRatio = overexposedCount / total;
      const p5Target = total * 0.05;
      const p95Target = total * 0.95;
      let acc = 0;
      let p5 = 0;
      let p95 = 255;
      let gotP5 = false;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (!gotP5 && acc >= p5Target) {
          p5 = v;
          gotP5 = true;
        }
        if (acc >= p95Target) {
          p95 = v;
          break;
        }
      }

      let targetBrightness = 1.0;
      let targetContrast = 1.0;
      let targetHighlightCompress = 0.0;

      if (overexposedRatio >= 0.04 || p95 >= 225) {
        const severity = Math.min(1.0, Math.max(overexposedRatio / 0.25, (p95 - 220) / 35));
        targetBrightness = Math.max(0.78, 0.96 - severity * 0.16);
        targetContrast = Math.max(0.92, 0.98 - severity * 0.06);
        targetHighlightCompress = 0.18 + severity * 0.37;
      } else {
        if (mean < 115) {
          targetBrightness = 1.0 + ((115 - mean) / 115) * 0.28;
        } else if (mean > 165) {
          targetBrightness = 1.0 - ((mean - 165) / 90) * 0.15;
        }
        targetBrightness = Math.max(0.85, Math.min(1.28, targetBrightness));

        const span = Math.max(40, p95 - p5);
        if (span < 175) {
          targetContrast = 1.0 + ((175 - span) / 175) * 0.22;
        }
        targetContrast = Math.max(0.95, Math.min(1.22, targetContrast));
      }

      return {
        brightness: targetBrightness,
        contrast: targetContrast,
        highlightCompress: targetHighlightCompress
      };
    },

    setAutoEnhanceTargets(params, immediate = false) {
      if (!params) return;
      this.targetEnhanceBrightness = params.brightness;
      this.targetEnhanceContrast = params.contrast;
      this.targetEnhanceHighlightCompress = params.highlightCompress;
      if (immediate) {
        this.enhanceBrightness = params.brightness;
        this.enhanceContrast = params.contrast;
        this.enhanceHighlightCompress = params.highlightCompress;
        this.syncEnhanceUniforms();
        this.needsUpdate = true;
      }
    },

    buildAutoEnhanceTimelineFromSprite(img, config) {
      if (!img || !config || !config.columns || !config.rows) return;
      try {
        const cellW = 16;
        const cellH = Math.max(9, Math.round((config.height / Math.max(1, config.width)) * cellW));
        const scaledW = config.columns * cellW;
        const scaledH = config.rows * cellH;
        const canvas = document.createElement('canvas');
        canvas.width = scaledW;
        canvas.height = scaledH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.drawImage(img, 0, 0, scaledW, scaledH);
        const imageData = ctx.getImageData(0, 0, scaledW, scaledH).data;
        const marginX = Math.floor(cellW * 0.2);
        const marginY = Math.floor(cellH * 0.2);

        const timeline = [];
        let lastValid = { brightness: 1.0, contrast: 1.0, highlightCompress: 0.0 };
        for (let r = 0; r < config.rows; r++) {
          for (let c = 0; c < config.columns; c++) {
            const sx = c * cellW + marginX;
            const ex = (c + 1) * cellW - marginX;
            const sy = r * cellH + marginY;
            const ey = (r + 1) * cellH - marginY;
            const res = this.computeAutoEnhanceFromImageData(imageData, sx, ex, sy, ey, scaledW);
            if (res) {
              lastValid = res;
              timeline.push(res);
            } else {
              timeline.push(lastValid);
            }
          }
        }
        this.autoEnhanceTimeline = {
          start: config.start ?? 0,
          interval: Math.max(1, config.interval || 15),
          items: timeline
        };
        if (this.isAutoEnhance) {
          this.applyAutoEnhanceFromTimeline(true);
        }
      } catch (e) {
        this.autoEnhanceTimeline = null;
      }
    },

    applyAutoEnhanceFromTimeline(immediate = false) {
      const tl = this.autoEnhanceTimeline;
      if (!this.isAutoEnhance || !tl || !tl.items || tl.items.length === 0) return false;
      const adjusted = Math.max(0, (this.currentTime || 0) - tl.start);
      const idx = Math.min(tl.items.length - 1, Math.floor(adjusted / tl.interval));
      this.setAutoEnhanceTargets(tl.items[idx], immediate);
      return true;
    },

    async sampleAndUpdateAutoEnhance(force = false) {
      if (!this.isAutoEnhance) return;
      if (this.autoEnhanceTimeline) {
        this.applyAutoEnhanceFromTimeline(force);
        return;
      }

      const video = this.$refs.vrVideo;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      if (!force && (video.paused || video.ended)) return;

      const now = Date.now();
      if (!force && this._lastVideoSampleAt && now - this._lastVideoSampleAt < 2500) {
        return;
      }
      if (this._samplingInFlight) return;

      const sampleW = 16;
      const sampleH = 9;
      if (!this._autoEnhanceCanvas) {
        const c = document.createElement('canvas');
        c.width = sampleW;
        c.height = sampleH;
        this._autoEnhanceCanvas = c;
        this._autoEnhanceCtx = c.getContext('2d', { willReadFrequently: true });
      }
      const ctx = this._autoEnhanceCtx;
      if (!ctx) return;

      const eyeW = this.viewMode === 'vr' ? Math.floor(video.videoWidth / 2) : video.videoWidth;
      const marginX = this.viewMode === 'vr' ? 0.20 : 0.10;
      const marginY = this.viewMode === 'vr' ? 0.20 : 0.10;
      const sx = Math.floor(eyeW * marginX);
      const sy = Math.floor(video.videoHeight * marginY);
      const sw = Math.floor(eyeW * (1 - marginX * 2));
      const sh = Math.floor(video.videoHeight * (1 - marginY * 2));
      if (sw <= 0 || sh <= 0) return;

      this._samplingInFlight = true;
      this._lastVideoSampleAt = now;
      try {
        if (typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(video, sx, sy, sw, sh, {
            resizeWidth: sampleW,
            resizeHeight: sampleH,
            resizeQuality: 'low'
          });
          ctx.drawImage(bitmap, 0, 0, sampleW, sampleH);
          bitmap.close();
        } else {
          ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sampleW, sampleH);
        }
        const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
        const params = this.computeAutoEnhanceFromImageData(data, 0, sampleW, 0, sampleH, sampleW);
        this.setAutoEnhanceTargets(params, force);
      } catch (e) {
        // ignore tainted canvas or transient draw errors
      } finally {
        this._samplingInFlight = false;
      }
    },

    toggleFovZoomMode() {
      this.isFovZoomMode = !this.isFovZoomMode;
      if (!this.isFovZoomMode && this.vr.camera) {
        const targetFov = this.isDistortionCorrected ? this.correctedFov : this.baseFov;
        ;[this.vr.camera, this.vr.cameraRight].forEach(cam => {
          if (!cam) return;
          cam.fov = targetFov;
          cam.updateProjectionMatrix();
        });
        this.currentFov = targetFov;
        this.updateControlsDistanceLimits();
        ;[this.vr.controls, this.vr.controlsRight].forEach(ctrl => {
          if (!ctrl) return;
          ctrl.enableZoom = true;
          ctrl.update();
        });
        this.needsUpdate = true;
      }
      this.handleMouseMove();
    },

    resetFovToBase() {
      if (!this.vr.camera) return;
      const targetFov = this.isDistortionCorrected ? this.correctedFov : this.baseFov;
      ;[this.vr.camera, this.vr.cameraRight].forEach(cam => {
        if (!cam) return;
        cam.fov = targetFov;
        cam.updateProjectionMatrix();
      });
      this.currentFov = targetFov;
      this.needsUpdate = true;
      this.handleMouseMove();
    },

    setFov(fov) {
      const cam = this.getActiveCamera();
      if (!cam) return;
      const clamped = Math.max(this.minFov, Math.min(this.maxFov, Number(fov) || this.baseFov));
      cam.fov = clamped;
      cam.updateProjectionMatrix();
      this.currentFov = clamped;
      this.isFovZoomMode = true;
      this.needsUpdate = true;
      this.handleMouseMove();
    },

    /**
     * ゆがみ補正モードを直接設定する
     * @param {boolean} corrected - true: 補正(ズーム), false: 標準(広角)
     */
    setDistortion(corrected) {
      if (!this.vr.camera) return;

      this.isDistortionCorrected = corrected;
      
      // ターゲットとなるFOVを決定
      const targetFov = this.isDistortionCorrected ? this.correctedFov : this.baseFov;

      // カメラのFOVを更新（左右両方に適用）
      ;[this.vr.camera, this.vr.cameraRight].forEach(cam => {
        if (!cam) return;
        cam.fov = targetFov;
        cam.updateProjectionMatrix();
      });
      this.currentFov = targetFov;
      
      // ズーム時の最小距離制限を調整
      this.updateControlsDistanceLimits();
      this.needsUpdate = true;
    },
    onCanvasMouseDown(event) {
      if (event && event.button !== 0) {
        return;
      }
      this.isDragging = true;
      this.dragStartX = event ? event.clientX : 0;
      this.dragStartY = event ? event.clientY : 0;
      this.mouseMoved = false; // 押し下げた瞬間は移動していない
    },
    onCanvasMouseMove(event) {
      if (this.isDragging && event) {
        const dx = event.clientX - this.dragStartX;
        const dy = event.clientY - this.dragStartY;
        if (dx * dx + dy * dy > 25) {
          this.mouseMoved = true; // 5px以上動いたらドラッグと判定
          this.enterFunManualView(this.doubleAngle ? this.activePane : 'left');
        }
      }
      this.handleMouseMove(); // UI表示用
    },
    onCanvasMouseUp(event) {
      if (event && event.button !== 0) {
        return;
      }
      if (!this.isDragging) {
        return;
      }
      this.isDragging = false;
      const dx = event ? event.clientX - this.dragStartX : 0;
      const dy = event ? event.clientY - this.dragStartY : 0;
      // 5px以内の移動（純粋な左クリック）: DET ON かつ人物枠クリックなら Raycaster で対象選択、それ以外は再生/一時停止
      if (!this.mouseMoved && (dx * dx + dy * dy <= 25)) {
        if (this.isPersonDetEnabled && this.detTracks.length > 0 && event && this.trySelectTrackByClick(event)) {
          return;
        }
        this.clickCandidates = [];
        this.togglePlay();
      }
    },
    onCanvasPointerCancel() {
      this.isDragging = false;
      this.mouseMoved = false;
    },
    handleMouseMove() {
      this.uiVisible = true;
      if (this.uiTimer) clearTimeout(this.uiTimer);
      this.uiTimer = setTimeout(() => {
        this.uiVisible = false;
      }, 3000);
    },
    handleMouseLeave() {
      if (this.uiTimer) clearTimeout(this.uiTimer);
      this.uiTimer = setTimeout(() => {
        this.uiVisible = false;
      }, 350);
    },

    togglePlay() {
      const video = this.$refs.vrVideo;
      if (!video) return;
      if (video.paused) {
        video.play().catch(() => {});
        this.$emit('sync-play', video.currentTime);
      } else {
        video.pause();
        this.$emit('sync-pause', video.currentTime);
      }
      this.handleMouseMove();
    },

    onStop() {
      const video = this.$refs.vrVideo;
      if (video) {
        video.pause();
        video.currentTime = 0;
        this.currentTime = 0;
        this.needsUpdate = true;
        this.$emit('sync-pause', 0);
        this.$emit('sync-seek', 0);
      }
      this.handleMouseMove(); // UI表示タイマーをリセット
    },

    onRewind() {
      const video = this.$refs.vrVideo;
      if (video) {
        const t = Math.max(0, video.currentTime - 10);
        video.currentTime = t;
        this.currentTime = t;
        this.needsUpdate = true;
        this.$emit('sync-seek', t);
      }
      this.handleMouseMove();
    },

    onFastForward() {
      const video = this.$refs.vrVideo;
      if (video) {
        const maxDur = Number.isFinite(video.duration) ? video.duration : video.currentTime + 10;
        const t = Math.min(maxDur, video.currentTime + 10);
        video.currentTime = t;
        this.currentTime = t;
        this.needsUpdate = true;
        this.$emit('sync-seek', t);
      }
      this.handleMouseMove();
    },

    // 表示切り替えメソッド
    // toggleRearMesh() {
    //   if (!this.vr.rearMesh) return;
      
    //   this.isRearVisible = !this.isRearVisible;
    //   this.vr.rearMesh.visible = this.isRearVisible;
    // },
    setRearMeshVisible(visible) {
      if (!this.vr.rearMesh) return;
      this.isRearVisible = !!visible;
      this.vr.rearMesh.visible = this.isRearVisible;
      if (this.vr.enhanceUniforms && this.vr.enhanceUniforms.uFillBlackMask) {
        this.vr.enhanceUniforms.uFillBlackMask.value = this.isRearVisible ? 1.0 : 0.0;
      }
      if (this.isRearVisible) {
        this.vr.scene.add(this.vr.rearMesh);
      } else {
        this.vr.scene.remove(this.vr.rearMesh);
      }
      this.needsUpdate = true;
    },
    toggleRearMesh() {
      if (!this.vr.rearMesh) return;
      this.rearVisibleBeforeFaceTrack = null;
      this.setRearMeshVisible(!this.isRearVisible);
    },
    async calibrateLensMask(video) {
      if (this.lensMaskCalibrated || this.lensMaskCalibBusy || !video || video.readyState < 2) return;
      const now = performance.now();
      if (now - (this.lastLensMaskCalibAt || 0) < 900) return;
      if (!video.videoWidth || !video.videoHeight || typeof createImageBitmap !== 'function') return;

      this.lastLensMaskCalibAt = now;
      this.lensMaskCalibBusy = true;
      try {
        const S = 160;
        const eyeW = Math.floor(video.videoWidth * 0.5);
        const eyeH = video.videoHeight;
        if (eyeW < 64 || eyeH < 64) return;
        const bitmap = await createImageBitmap(video, 0, 0, eyeW, eyeH, {
          resizeWidth: S,
          resizeHeight: S,
          resizeQuality: 'low'
        });
        if (!this._lensMaskCanvas) {
          this._lensMaskCanvas = document.createElement('canvas');
          this._lensMaskCanvas.width = S;
          this._lensMaskCanvas.height = S;
          this._lensMaskCtx = this._lensMaskCanvas.getContext('2d', { willReadFrequently: true });
        }
        const ctx = this._lensMaskCtx;
        ctx.drawImage(bitmap, 0, 0, S, S);
        bitmap.close();
        const data = ctx.getImageData(0, 0, S, S).data;

        // 暗転・フェードイン中のフレームはスキップして1秒後に再計測
        let centerSum = 0;
        let centerCnt = 0;
        for (let y = 48; y < 112; y += 4) {
          for (let x = 48; x < 112; x += 4) {
            const o = (y * S + x) * 4;
            centerSum += Math.max(data[o], data[o + 1], data[o + 2]);
            centerCnt++;
          }
        }
        if (centerCnt === 0 || (centerSum / centerCnt) < 18) return;

        const isBlack = (x, y) => {
          const cx = Math.max(0, Math.min(S - 1, x));
          const cy = Math.max(0, Math.min(S - 1, y));
          const o = (cy * S + cx) * 4;
          return Math.max(data[o], data[o + 1], data[o + 2]) < 18;
        };

        // 左右それぞれの黒帯幅を計測（最大35%幅まで対応、IPPA/メーカーロゴ等の内部小領域は連続非黒判定で読み飛ばす）
        const wSym = new Float32Array(S);
        const wLeft = new Float32Array(S);
        const wRight = new Float32Array(S);
        const maxScan = Math.floor(S * 0.35);
        const isSustainedValid = (startX, y, dir) => {
          let nonBlack = 0;
          for (let k = 0; k < 8; k++) {
            if (!isBlack(startX + dir * k * 2, y)) nonBlack++;
          }
          return nonBlack >= 6;
        };
        for (let y = 4; y < S - 4; y++) {
          let wL = 0;
          for (let d = 0; d < maxScan; d++) {
            if (!isBlack(d, y) && isSustainedValid(d, y, 1)) {
              wL = d;
              break;
            }
            wL = d + 1;
          }
          let wR = 0;
          for (let d = 0; d < maxScan; d++) {
            const x = S - 1 - d;
            if (!isBlack(x, y) && isSustainedValid(x, y, -1)) {
              wR = d;
              break;
            }
            wR = d + 1;
          }
          wLeft[y] = wL / S;
          wRight[y] = wR / S;
          // 左右対称な物理レンズケラレのみを抽出し、片側の暗い植物・テレビ・服を完全除外
          wSym[y] = Math.min(wL, wR) / S;
        }

        const medianOf = (arr) => {
          if (!arr.length) return 0;
          const sorted = arr.slice().sort((a, b) => a - b);
          return sorted[Math.floor(sorted.length * 0.5)];
        };

        const rejectOrRetry = () => {
          this._lensMaskSkipCount = (this._lensMaskSkipCount || 0) + 1;
          if (this.vr && this.vr.enhanceUniforms && (!this._lensMaskSamples || this._lensMaskSamples.length === 0)) {
            if (this.vr.enhanceUniforms.uLensMaskW) this.vr.enhanceUniforms.uLensMaskW.value = 0.0;
          }
          if (this._lensMaskSkipCount >= 15) {
            this.lensMaskCalibrated = true;
          }
          this.needsUpdate = true;
        };

        // 中央帯（v = 0.40〜0.60）の上位75%点から黒半円の最大幅を推定
        const midSamples = [];
        const midDiffs = [];
        for (let y = 64; y <= 96; y++) {
          midSamples.push(wSym[y]);
          midDiffs.push(Math.abs(wLeft[y] - wRight[y]));
        }
        midSamples.sort((a, b) => a - b);
        const midW = midSamples[Math.floor(midSamples.length * 0.75)] || 0;

        if (midW < 0.015) {
          // この動画には黒半円レンズケラレが存在しない（即確定）
          if (this.vr && this.vr.enhanceUniforms) {
            if (this.vr.enhanceUniforms.uLensMaskW) this.vr.enhanceUniforms.uLensMaskW.value = 0.0;
          }
          this.lensMaskCalibrated = true;
          this.needsUpdate = true;
          return;
        }

        // 対策①: 上限飽和チェック（黒背景・暗転フレームの誤検出を防止）
        if (midW >= 0.33) {
          rejectOrRetry();
          return;
        }

        // 対策①: 左右対称性チェック（片側のみ大きく暗い場合を除外。暗い壁やロゴによる軽微な非対称は許容）
        if (medianOf(midDiffs) > 0.16) {
          rejectOrRetry();
          return;
        }

        // 対策①: 上下端チェック（物理的な黒半円なら上下端は細く収束する。両方とも広く黒ければ黒背景）
        const topSamples = [];
        const botSamples = [];
        for (let y = 6; y <= 18; y++) topSamples.push(wSym[y]);
        for (let y = 142; y <= 154; y++) botSamples.push(wSym[y]);
        const topW = medianOf(topSamples);
        const botW = medianOf(botSamples);
        const edgeLimit = Math.max(0.06, midW * 0.40);
        if (topW > edgeLimit && botW > edgeLimit) {
          rejectOrRetry();
          return;
        }

        // 滑らかな楕円弧 W(v) = Wmax * sqrt(max(0, 1 - ((v - Cy) / Hhalf)^2)) を (Wmax, Hhalf, Cy) で L1 フィッティング
        // はみ出し（黒の取り残し）を防ぐため、過小評価に 2.2 倍の重みを与える非対称 L1 誤差を使用
        let bestW = midW;
        let bestH = 0.42;
        let bestCy = 0.5;
        let bestErr = Infinity;
        let sampleCount = 0;
        for (let y = 6; y <= 153; y += 3) sampleCount++;
        for (let ci = -4; ci <= 4; ci++) {
          const candCy = 0.5 + ci * 0.015;
          for (let wi = -2; wi <= 5; wi++) {
            const candW = Math.max(0.015, Math.min(0.32, midW + wi * 0.005));
            for (let hi = 24; hi <= 66; hi += 2) {
              const candH = hi * 0.01;
              let err = 0;
              for (let y = 6; y <= 153; y += 3) {
                const v = (y + 0.5) / S;
                const nv = (v - candCy) / candH;
                const pred = Math.abs(nv) < 1 ? candW * Math.sqrt(1 - nv * nv) : 0;
                const diff = wSym[y] - pred;
                err += diff > 0 ? diff * 2.2 : -diff;
              }
              if (err < bestErr) {
                bestErr = err;
                bestW = candW;
                bestH = candH;
                bestCy = candCy;
              }
            }
          }
        }

        // 対策①: 楕円フィッティング適合度チェック（重みなしL1平均誤差で判定し、2.2倍重みやロゴ/暗床の影響を緩和）
        let rawErrSum = 0;
        for (let y = 6; y <= 153; y += 3) {
          const v = (y + 0.5) / S;
          const nv = (v - bestCy) / bestH;
          const pred = Math.abs(nv) < 1 ? bestW * Math.sqrt(1 - nv * nv) : 0;
          rawErrSum += Math.abs(wSym[y] - pred);
        }
        const avgRawErr = sampleCount > 0 ? rawErrSum / sampleCount : Infinity;
        if (avgRawErr > 0.055) {
          rejectOrRetry();
          return;
        }

        // 対策②: 複数フレーム計測（2回目で仮適用、3回目の中央値で確定）
        if (!Array.isArray(this._lensMaskSamples)) this._lensMaskSamples = [];
        this._lensMaskSamples.push({ w: bestW, h: bestH, cy: bestCy });
        if (this._lensMaskSamples.length < 2) {
          return;
        }
        const pickMedian = (key) => {
          const vals = this._lensMaskSamples.map(s => s[key]).sort((a, b) => a - b);
          return vals[Math.floor((vals.length - 1) / 2)];
        };
        const finalW = pickMedian('w');
        const finalH = pickMedian('h');
        const finalCy = pickMedian('cy');

        if (this.vr && this.vr.enhanceUniforms) {
          if (this.vr.enhanceUniforms.uLensMaskW) this.vr.enhanceUniforms.uLensMaskW.value = Math.min(0.32, finalW + 0.0025);
          if (this.vr.enhanceUniforms.uLensMaskH) this.vr.enhanceUniforms.uLensMaskH.value = finalH;
          if (this.vr.enhanceUniforms.uLensMaskCy) this.vr.enhanceUniforms.uLensMaskCy.value = finalCy;
        }
        if (this._lensMaskSamples.length >= 3) {
          this.lensMaskCalibrated = true;
        }
        this.needsUpdate = true;
      } catch (e) {
        // ignore transient errors
      } finally {
        this.lensMaskCalibBusy = false;
      }
    },
    onRecenter() {
      if (this.paneTrackZoomScale) {
        this.paneTrackZoomScale = { left: 1.0, right: 1.0 };
      }
      if (this.vr.controls && this.vr.camera) {
        this.vr.controls.reset();
        this.setDistortion(true); // デフォルトのゆがみ補正表示に戻す
        this.vr.camera.position.set(100, 0, 0);
        this.vr.camera.lookAt(0, 0, 0);
      }
      if (this.vr.controlsRight && this.vr.cameraRight) {
        this.vr.controlsRight.reset();
        this.vr.cameraRight.position.set(100, 0, 0);
        this.vr.cameraRight.lookAt(0, 0, 0);
      }
      this.currentDistance = 100;
      this.needsUpdate = true;
      this.handleMouseMove();
    },

    onToggleMute() {
      const video = this.$refs.vrVideo;
      if (!video) return;

      this.isMuted = !this.isMuted;
      
      if (this.isMuted) {
        // ミュート時：現在の値を保存して0にする
        this.lastVolume = this.currentVolume;
        this.currentVolume = 0;
      } else {
        // 解除時：保存していた値に戻す（0だった場合は1.0にする）
        this.currentVolume = this.lastVolume > 0 ? this.lastVolume : 1.0;
      }

      video.muted = this.isMuted;
      video.volume = this.currentVolume;
      
      // スライダーの見た目も同期させる
      const volumeBar = this.$el.querySelector('.volume-bar');
      if (volumeBar) volumeBar.value = this.currentVolume;
        this.handleMouseMove();
    },

    onToggleFullScreen() {
      // canvas コンテナ要素を全画面化の対象とする
      const container = this.$el.querySelector('.vr-canvas-container');
      
      if (!document.fullscreenElement) {
        // 全画面開始
        if (container.requestFullscreen) {
          container.requestFullscreen();
        } else if (container.webkitRequestFullscreen) {
          container.webkitRequestFullscreen(); // Safari用
        }
      } else {
        // 全画面解除
        if (document.exitFullscreen) {
          document.exitFullscreen();
        }
      }
      this.handleMouseMove();
    },

    // シークバーを触り始めた時
    onSeekStart() {
      this.isSeeking = true;
      this.handleMouseMove(); // UIが消えないように
    },

    // シークバーを動かしている最中 (プレビュー感覚で時間を更新)
    onSeekInput(e) {
      this.currentTime = parseFloat(e.target.value);
      this.handleMouseMove();
    },

    onSeekEnd(e) {
      const video = this.$refs.vrVideo;
      const seekBar = this.$el.querySelector('.seek-bar');
      if (!video || !seekBar || !Number.isFinite(this.duration)) {
        this.isSeeking = false;
        return;
      }

      // --- updateThumbnail と同じ計算ロジックを適用 ---
      const rect = seekBar.getBoundingClientRect();
      let x = e.clientX - rect.left;
      x = Math.max(0, Math.min(x, rect.width));

      // ピクセルベースで時間を算出
      const seekValue = (x * this.duration) / rect.width;

      if (Number.isFinite(seekValue)) {
        video.currentTime = seekValue;
        this.currentTime = seekValue;
        this.needsUpdate = true;
        this.$emit('sync-seek', seekValue);
      }

      this.isSeeking = false;
      this.onFunSeekCutReset();
      this.handleMouseMove();
    },

    onDocumentMouseWheel(event) {
      // 追従モード選択アイコン・設定パネル上のホイール操作は各要素のスクロール/操作へ委譲
      const targetEl = event.target && event.target.nodeType === 3 ? event.target.parentElement : event.target;
      if (targetEl && typeof targetEl.closest === 'function' && (targetEl.closest('.track-edge-dock') || targetEl.closest('.zoom-tuning-hud'))) {
        return;
      }

      // 右クリック押下中のホイール操作：前後に10秒単位でスキップ
      if ((event.buttons & 2) !== 0) {
        event.preventDefault();
        event.stopPropagation();
        if (event.deltaY < 0) {
          this.onFastForward();
        } else if (event.deltaY > 0) {
          this.onRewind();
        }
        return;
      }

      if (this.viewMode !== 'vr') {
        return;
      }

      // ダブルアングル時はマウスカーソル位置のペインを対象にする
      if (this.doubleAngle) {
        const isRight = event.target === this.$refs.rightPaneOverlay;
        this.activePane = isRight ? 'right' : 'left';
      } else {
        this.activePane = 'left';
      }
      const cam = this.getActiveCamera();
      const ctrl = this.getActiveControls();
      if (!cam || !ctrl) return;

      // 追従モード（DET）ON 中のホイール操作：
      // ・TRACKING 中は「まずカメラ距離で調整、収まらない場合のみ視野角（FOV）調整」で paneTrackZoomScale を更新
      // ・RECONFIRMING / LOST / MANUAL_VIEW / UNSELECTED 中のホイール操作も倍率を paneTrackZoomScale へ引き継ぎ、
      //   ID 変更や再識別復帰時に初期倍率へ戻らないようにする
      const wheelPaneKey = this.doubleAngle ? this.activePane : 'left';
      const isPaneTracking = Boolean(
        this.isPersonDetEnabled &&
        this.paneTargets &&
        this.paneTargets[wheelPaneKey] &&
        this.paneTargets[wheelPaneKey].state === TRACK_STATE.TRACKING
      );
      if (this.isPersonDetEnabled) {
        if (!this.paneTrackZoomScale) this.paneTrackZoomScale = { left: 1.0, right: 1.0 };
        const factor = event.deltaY < 0 ? 1.12 : (1 / 1.12);
        const curScale = this.paneTrackZoomScale[wheelPaneKey] || 1.0;
        const nextScale = Math.max(0.30, Math.min(4.0, curScale * factor));
        this.paneTrackZoomScale[wheelPaneKey] = nextScale;
        if (isPaneTracking) {
          event.preventDefault();
          ctrl.enableZoom = false;
          // 目標距離・FOV を即座に再計算し、応答良く距離優先で反映
          const cc = this.paneCamCtrl && this.paneCamCtrl[wheelPaneKey];
          const region = this.paneTargetRegion && this.paneTargetRegion[wheelPaneKey];
          const video = this.$refs.vrVideo;
          if (cc && region) {
            this.syncCameraControllerTuning(cc);
            cc.updateTarget(
              region,
              this.paneTargetRegionTime[wheelPaneKey],
              video ? (video.currentTime || 0) : 0,
              cam,
              ctrl,
              this.vrProjectionMode,
              this.getPaneFillRatio(wheelPaneKey),
              nextScale
            );
            cc.applySmoothing(cam, ctrl, 0.016, true);
            this.currentFov = cam.fov;
            this.currentDistance = Math.round(cam.position.distanceTo(ctrl.target));
          }
          this.needsUpdate = true;
          return;
        }
      }

      // Ctrlキーが押されている場合、またはズームモードONの場合のみ FOV を変更
      if (event.ctrlKey || this.isFovZoomMode) {
        event.preventDefault(); // ブラウザ全体のズームを防止
        
        // OrbitControls のズームを一時的に無効化
        ctrl.enableZoom = false;

        // 初期FOV付近では大きく、ズーム終盤(低FOV)では2°に近づく段階的ステップ（FOV 15°〜100°）
        const zoomStep = Math.max(2, cam.fov * 0.08);
        if (event.deltaY < 0) {
          // ホイール上：FOVを小さく（ゆがみ補正/ズーム）
          cam.fov = Math.max(this.minFov, cam.fov - zoomStep);
        } else {
          // ホイール下：FOVを大きく（広角）
          cam.fov = Math.min(this.maxFov, cam.fov + zoomStep);
        }

        cam.updateProjectionMatrix();
        this.currentFov = cam.fov;
        this.needsUpdate = true;
      } else {
        // Ctrlが押されていない場合は OrbitControls のズーム（距離移動）を有効にする
        // 初期距離(dist=100)付近では zoomSpeed を大きくし、終盤(dist>=700)で 2.0 に近づける
        const dist = cam.position.distanceTo(ctrl.target);
        const t = Math.min(1, Math.max(0, (dist - 100) / 600));
        ctrl.zoomSpeed = 2.0 + 6.0 * Math.pow(1 - t, 1.5);
        ctrl.enableZoom = true;
        this.needsUpdate = true;
      }
    },

    onVolumeChange(event) {
      const video = this.$refs.vrVideo;
      if (!video) return;

      const val = parseFloat(event.target.value);
      this.currentVolume = val;
      video.volume = val;

      // 音量が0より大きければミュートを自動解除、0ならミュート状態にする
      if (val > 0) {
        this.isMuted = false;
        video.muted = false;
      } else {
        this.isMuted = true;
        video.muted = true;
      }
    },

    // 秒(数)を 00:00 形式の文字列に変換する
    formatTime(seconds) {
      if (!seconds || isNaN(seconds)) return '00:00';
      const min = Math.floor(seconds / 60);
      const sec = Math.floor(seconds % 60);
      return `${min.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
    },

    // ビデオのメタデータが読み込まれたら総時間を取得
    onLoadedMetadata() {
      const video = this.$refs.vrVideo;
      if (video) {
        this.duration = video.duration;
        this.$emit('metadata-loaded', video);
      }
    },

    onTimeUpdate() {
      const video = this.$refs.vrVideo;
      if (video && !this.isSeeking) {
        // シーク操作中でなければ、現在の再生位置を更新
        this.currentTime = video.currentTime;
        this.$emit('time-update', video.currentTime);
      }
    },

    syncPlayback({ action, time, paused } = {}) {
      const video = this.$refs.vrVideo;
      if (!video) return;

      if (video.playbackRate !== 1.0) {
        video.playbackRate = 1.0;
      }

      if (typeof time === 'number' && Number.isFinite(time)) {
        if (Math.abs(video.currentTime - time) > 0.1) {
          video.currentTime = time;
          this.currentTime = time;
          this.needsUpdate = true;
        }
      }

      if (action === 'play' || paused === false) {
        if (video.paused) {
          video.play().catch(() => {});
        }
      } else if (action === 'pause' || paused === true) {
        if (!video.paused) {
          video.pause();
        }
      }
    },

    getTrackColor(trackId) {
      return TRACK_COLORS[Math.abs((trackId || 1) - 1) % TRACK_COLORS.length];
    },
    getFunStateLabel(st) {
      const map = {
        UNSELECTED: '未選択',
        TRACKING: '追従中',
        RECONFIRMING: '再確認中',
        LOST: '見失い',
        MANUAL_VIEW: '手動操作'
      };
      return map[st] || st;
    },
    formatCastImageURL(u, size = '200,fit') {
      if (!u) return '/ui/images/blank_female_profile.png';
      if (u.startsWith('http://') || u.startsWith('https://')) {
        return `/img/${size}/${u.replace('://', ':/')}`;
      }
      if (u.startsWith('//')) {
        return `/img/${size}/https:/${u.slice(2)}`;
      }
      return u;
    },
    formatFunTrackPreviewLabel(opt) {
      if (this.activePaneHasRefs) {
        const status = (opt.isCastMatched || opt.isLocked) ? '一致' : '候補';
        if (opt.similarity != null) {
          const emaPct = Math.round(opt.similarity * 100);
          const rawPct = opt.rawSimilarity != null ? Math.round(opt.rawSimilarity * 100) : null;
          const frontPct = opt.frontality != null ? Math.round(opt.frontality * 100) : null;
          if (rawPct != null && frontPct != null) return `${status} ${emaPct}% (瞬${rawPct}/正${frontPct})`;
          return `${status} ${emaPct}%`;
        }
        return `${status} --%`;
      }
      return `${opt.isLocked ? '追従中' : '候補'} ID#${opt.trackId}`;
    },
    showFunTrackPreview(ev, opt) {
      if (!ev || !ev.currentTarget || !opt || !opt.dataUrl) return;
      const rect = ev.currentTarget.getBoundingClientRect();
      const previewW = 160;
      let left = rect.left + rect.width * 0.5 - previewW * 0.5;
      left = Math.max(8, Math.min(window.innerWidth - previewW - 8, left));
      const top = rect.bottom + 10;
      let status = '検出中';
      let tone = 'detected';
      if (opt.isStale) {
        status = '未検出 (保持)';
        tone = 'stale';
      } else if (opt.isCastMatched || opt.isLocked) {
        status = '追従中';
        tone = 'tracking';
      } else if (opt.isReconfirming) {
        status = '再確認中';
        tone = 'reconfirming';
      }
      const hasStats = this.activePaneHasRefs || opt.similarity != null;
      const meta = {
        status,
        tone,
        trackId: opt.trackId,
        hasStats,
        emaText: opt.similarity != null ? `${Math.round(opt.similarity * 100)}%` : '--%',
        rawText: opt.rawSimilarity != null ? `${Math.round(opt.rawSimilarity * 100)}%` : '',
        frontText: opt.frontality != null ? `${Math.round(opt.frontality * 100)}%` : ''
      };
      this.funPersonPreview = {
        src: opt.dataUrl,
        label: `${status} ID#${opt.trackId}`,
        meta,
        left,
        top
      };
    },
    showFunPersonPreview(ev, src, label) {
      if (!ev || !ev.currentTarget || !src) return;
      const rect = ev.currentTarget.getBoundingClientRect();
      const previewW = 160;
      let left = rect.left + rect.width * 0.5 - previewW * 0.5;
      left = Math.max(8, Math.min(window.innerWidth - previewW - 8, left));
      const top = rect.bottom + 10;
      this.funPersonPreview = { src, label: label || '', meta: null, left, top };
    },
    syncFunTrackingUi() {
      if (!this.paneTargets) return;
      ['left', 'right'].forEach(k => {
        const tm = this.paneTargets[k];
        this.$set(this.paneTrackState, k, tm.state);
        this.$set(this.paneBoundaryClamped, k, Boolean(this.paneCamCtrl[k] && this.paneCamCtrl[k].clampedAtBoundary));
        let lbl = '';
        if (tm.lockedCastActorId !== null) {
          const actor = (this.castActors || []).find(a => a.id === tm.lockedCastActorId);
          lbl = actor ? actor.name : `Cast#${tm.lockedCastActorId}`;
          if (tm.targetTrackId != null) lbl += ` (ID#${tm.targetTrackId})`;
        } else if (tm.targetTrackId != null) {
          lbl = `ID#${tm.targetTrackId}`;
        }
        this.$set(this.paneTargetLabel, k, lbl);
      });
      const activeTm = this.paneTargets[this.activePane || 'left'];
      this.activePaneLockedCastId = activeTm ? activeTm.lockedCastActorId : null;
      this.activePaneHasRefs = Boolean(activeTm && activeTm.refEmbeddings.length > 0);
    },
    enterFunManualView(paneKey) {
      if (!this.paneTargets || !this.paneTargets[paneKey]) return;
      const tm = this.paneTargets[paneKey];
      if (tm.state !== TRACK_STATE.UNSELECTED && tm.state !== TRACK_STATE.MANUAL_VIEW) {
        tm.enterManualView();
        const ctrl = paneKey === 'right' ? this.vr.controlsRight : this.vr.controls;
        if (ctrl && !this.isFovZoomMode) ctrl.enableZoom = true;
        this.syncFunTrackingUi();
      }
    },
    resumeFunTracking(paneKey) {
      if (!this.paneTargets || !this.paneTargets[paneKey]) return;
      this.paneTargets[paneKey].resumeFromManualView(this.detTracks);
      this.syncFunTrackingUi();
      this.needsUpdate = true;
    },
    clearFunTarget(paneKey) {
      if (!this.paneTargets || !this.paneTargets[paneKey]) return;
      this.paneTargets[paneKey].reset();
      this.paneCamCtrl[paneKey].reset();
      this.paneTargetRegion[paneKey] = null;
      if (this.paneFaceAnchor) this.paneFaceAnchor[paneKey] = null;
      const ctrl = paneKey === 'right' ? this.vr.controlsRight : this.vr.controls;
      if (ctrl && !this.isFovZoomMode) ctrl.enableZoom = true;
      this.syncFunTrackingUi();
      this.needsUpdate = true;
    },
    onFunSeekCutReset() {
      // シーク・カット替わり時: MOT をリセットしつつ、顔アンカーを持つペインは RECONFIRMING で自動再識別へ移行
      if (this.motTracker) this.motTracker.reset();
      this.detTracks = [];
      this.detPersonBoxes = [];
      if (this.paneTargets) {
        ['left', 'right'].forEach(k => {
          const tm = this.paneTargets[k];
          this.paneCamCtrl[k].reset();
          this.paneTargetRegion[k] = null;
          if (this.paneFaceAnchor) this.paneFaceAnchor[k] = null;
          if (this.panePartCache) this.panePartCache[k] = null;
          if (tm.refEmbeddings.length > 0 && tm.state !== TRACK_STATE.UNSELECTED) {
            tm.targetTrackId = null;
            tm.trackFaceStats.clear();
            tm.lastVerifyAt = 0;
            tm.state = tm.isManualView ? TRACK_STATE.MANUAL_VIEW : TRACK_STATE.RECONFIRMING;
          } else if (tm.state !== TRACK_STATE.UNSELECTED) {
            tm.targetTrackId = null;
            tm.state = TRACK_STATE.LOST;
          }
        });
        this.syncFunTrackingUi();
      }
      this.needsUpdate = true;
    },
    async extractFaceAnchorForTrack(track) {
      const video = this.$refs.vrVideo;
      if (!video || !this.detExtractor || !track || !track.box) return null;
      try {
        const headRegion = {
          x1: track.box.x1,
          y1: track.box.y1,
          x2: track.box.x2,
          y2: track.box.y1 + (track.box.y2 - track.box.y1) * 0.52
        };
        const roi = typeof this.detExtractor.extractLeftEyeRoiCanvasAsync === 'function'
          ? await this.detExtractor.extractLeftEyeRoiCanvasAsync(video, headRegion, 0.15, 360)
          : this.detExtractor.extractLeftEyeRoi(video, headRegion, 0.15, 360);
        if (!roi) return null;
        const dets = await detectFacesWithYuNet(roi.canvas, 0.46, 0.35);
        if (!Array.isArray(dets) || dets.length === 0) return null;
        let best = dets[0];
        let maxArea = 0;
        for (let i = 0; i < dets.length; i++) {
          const b = dets[i].boundingBox;
          const area = b ? b.width * b.height : 0;
          if (area > maxArea) {
            maxArea = area;
            best = dets[i];
          }
        }
        const b = best.boundingBox;
        const rw = roi.canvas.width;
        const rh = roi.canvas.height;
        const localCand = {
          cx: (b.originX + b.width * 0.5) / rw,
          cy: (b.originY + b.height * 0.5) / rh,
          width: b.width / rw,
          height: b.height / rh,
          landmarks: best.keypoints || null
        };
        return await extractFaceRecEmbedding(roi.canvas, localCand);
      } catch (e) {
        return null;
      }
    },
    async selectFunTrackById(trackId, paneOverride = null) {
      const paneKey = paneOverride || (this.doubleAngle ? this.activePane : 'left');
      if (!this.isPersonDetEnabled) this.togglePersonDetection();
      const tr = this.detTracks.find(t => t.id === trackId) || null;
      const tm = this.paneTargets[paneKey];
      tm.selectByTrackId(trackId, null);
      this.syncFunTrackingUi();
      this.needsUpdate = true;
      // クリック選択した人物の顔特徴量をアンカー保存し、シーク・カット替わり後も自動再識別できるようにする
      if (tr) {
        const anchor = await this.extractFaceAnchorForTrack(tr);
        if (anchor && !this.isComponentDestroyed && tm.targetTrackId === trackId && tm.lockedCastActorId === null) {
          tm.refEmbeddings = [anchor];
          this.syncFunTrackingUi();
        }
      }
    },
    async selectFunCastActor(actor) {
      if (!actor) return;
      const paneKey = this.doubleAngle ? this.activePane : 'left';
      if (!this.isPersonDetEnabled) this.togglePersonDetection();
      this.castLockLoading = true;
      try {
        let refs = getCachedActorFaceEmbeddings(actor.id);
        if (!Array.isArray(refs) || refs.length === 0) {
          const urls = [];
          if (actor.face_image_url) urls.push(actor.face_image_url);
          if (actor.image_url && actor.image_url !== actor.face_image_url) urls.push(actor.image_url);
          const extracted = [];
          for (let i = 0; i < urls.length; i++) {
            const img = await new Promise((resolve) => {
              const el = new Image();
              el.crossOrigin = 'anonymous';
              el.onload = () => resolve(el);
              el.onerror = () => resolve(null);
              el.src = this.formatCastImageURL(urls[i], '400,fit');
            });
            if (!img) continue;
            const emb = await extractFaceRecEmbeddingFromImage(img);
            if (emb) extracted.push(emb);
          }
          refs = extracted;
          if (refs.length > 0) setCachedActorFaceEmbeddings(actor.id, refs);
        }
        this.paneTargets[paneKey].selectByCastActor(actor.id, refs);
        this.syncFunTrackingUi();
        this.needsUpdate = true;
      } finally {
        this.castLockLoading = false;
      }
    },
    trySelectTrackByClick(event) {
      if (!this.vr || !this.vr.frontMesh || !this.$refs.vrCanvas) return false;
      const rect = this.$refs.vrCanvas.getBoundingClientRect();
      const paneKey = this.doubleAngle ? this.activePane : 'left';
      let localX = event.clientX - rect.left;
      let viewW = rect.width;
      if (this.doubleAngle) {
        const splitW = rect.width * (this.doubleAngleLeftRatio / 100);
        if (paneKey === 'left') {
          viewW = splitW;
        } else {
          localX -= splitW;
          viewW = rect.width - splitW;
        }
      }
      const ndcX = (localX / Math.max(1, viewW)) * 2 - 1;
      const ndcY = -((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      const cam = paneKey === 'right' && this.doubleAngle ? this.vr.cameraRight : this.vr.camera;
      const hit = raycastClickToLeftEyeImage(ndcX, ndcY, cam, this.vr.frontMesh, this.vrProjectionMode);
      if (!hit) return false;

      const hits = this.paneTargets[paneKey].findTracksAtPoint(this.detTracks, hit.x, hit.y);
      if (hits.length === 1) {
        this.clickCandidates = [];
        this.selectFunTrackById(hits[0].id, paneKey);
        return true;
      }
      if (hits.length > 1) {
        this.clickCandidates = hits;
        this.clickPickerPos = {
          left: Math.min(rect.width - 190, Math.max(8, event.clientX - rect.left)),
          top: Math.min(rect.height - 140, Math.max(8, event.clientY - rect.top))
        };
        return true;
      }
      return false;
    },
    confirmFunClickCandidate(cand) {
      this.clickCandidates = [];
      this.selectFunTrackById(cand.id, this.doubleAngle ? this.activePane : 'left');
    },
    revokeLiveTrackThumbUrls(thumbs) {
      if (!Array.isArray(thumbs)) return;
      for (let i = 0; i < thumbs.length; i++) {
        const u = thumbs[i] && thumbs[i].dataUrl;
        if (u && typeof u === 'string' && u.startsWith('blob:')) {
          try { URL.revokeObjectURL(u); } catch (e) {}
        }
      }
    },
    async updateLiveTrackThumbs(video, now) {
      const THUMB_HOLD_MS = Math.max(1000, (Number(this.trackLostHoldSec) || 3.5) * 1000);
      const prev = this.liveTrackThumbs || [];
      if (!video || !this.detExtractor) {
        this.revokeLiveTrackThumbUrls(prev);
        this.liveTrackThumbs = [];
        return;
      }

      if (this.detTracks.length === 0) {
        const kept = [];
        const expired = [];
        for (let i = 0; i < prev.length; i++) {
          const item = prev[i];
          if (item && now - (item.lastSeenAt || 0) <= THUMB_HOLD_MS) {
            kept.push({
              ...item,
              isLocked: false,
              isCastMatched: false,
              isStale: true
            });
          } else {
            expired.push(item);
          }
        }
        if (expired.length > 0 || kept.some((k, idx) => prev[idx] && k.isStale !== prev[idx].isStale)) {
          this.liveTrackThumbs = kept;
          this.revokeLiveTrackThumbUrls(expired);
        }
        return;
      }

      if (now - (this.lastThumbAt || 0) < 2000) return;
      this.lastThumbAt = now;
      const activeKey = this.doubleAngle ? this.activePane : 'left';
      const tm = this.paneTargets[activeKey];
      const tracksSnapshot = this.detTracks.slice();
      const activeIds = new Set(tracksSnapshot.map(t => t.id));
      const thumbs = [];
      for (let i = 0; i < tracksSnapshot.length; i++) {
        if (i > 0) {
          await new Promise(resolve => requestAnimationFrame(() => resolve()));
          if (this.isComponentDestroyed || !this.isPersonDetEnabled) {
            this.revokeLiveTrackThumbUrls(thumbs);
            return;
          }
        }
        const tr = tracksSnapshot[i];
        const stat = tm.trackFaceStats.get(tr.id);
        const isTarget = tm.targetTrackId === tr.id;
        // 非追従ターゲットかつ顔未検出（--%）のまま端に寄った候補・低信頼候補は誤検出（黒半円＋壁等）として表示を除外
        if (!isTarget && !(stat && stat.faceBox)) {
          const bwNorm = tr.box.x2 - tr.box.x1;
          const isNarrowSideEdge = (tr.box.x1 <= 0.04 && tr.box.x2 <= 0.38) || (tr.box.x2 >= 0.96 && tr.box.x1 >= 0.62);
          if ((isNarrowSideEdge && bwNorm <= 0.36) || (tr.score || 0) < 0.45) {
            continue;
          }
        }
        const cropBox = (stat && stat.faceBox) ? stat.faceBox : {
          x1: tr.box.x1 + (tr.box.x2 - tr.box.x1) * 0.14,
          y1: tr.box.y1,
          x2: tr.box.x2 - (tr.box.x2 - tr.box.x1) * 0.14,
          y2: tr.box.y1 + (tr.box.y2 - tr.box.y1) * 0.36
        };
        const dataUrl = await this.detExtractor.cropLeftEyeThumbBlobUrl(video, cropBox, 160, this.vrProjectionMode);
        if (!dataUrl) continue;
        thumbs.push({
          trackId: tr.id,
          dataUrl,
          faceBox: { ...cropBox },
          isLocked: isTarget && tm.lockedCastActorId === null && tm.state === TRACK_STATE.TRACKING,
          isCastMatched: isTarget && tm.lockedCastActorId !== null && tm.state === TRACK_STATE.TRACKING,
          isReconfirming: !isTarget ? (tm.state === TRACK_STATE.RECONFIRMING && tm.refEmbeddings.length > 0) : (tm.state === TRACK_STATE.RECONFIRMING),
          isStale: false,
          lastSeenAt: now,
          similarity: stat && stat.emaSim != null ? stat.emaSim : null,
          rawSimilarity: stat && stat.rawSim != null ? stat.rawSim : null,
          frontality: stat && stat.frontality != null ? stat.frontality : null
        });
      }

      // 一時的に見失ったIDのサムネイルも一定時間保持してチラつきを防ぐ
      const reusedUrls = new Set();
      for (let i = 0; i < prev.length; i++) {
        const item = prev[i];
        if (!item || activeIds.has(item.trackId)) continue;
        if (now - (item.lastSeenAt || 0) <= THUMB_HOLD_MS) {
          thumbs.push({
            ...item,
            isLocked: false,
            isCastMatched: false,
            isStale: true
          });
          if (item.dataUrl) reusedUrls.add(item.dataUrl);
        }
      }

      this.liveTrackThumbs = thumbs;
      const toRevoke = prev.filter(item => item && item.dataUrl && !reusedUrls.has(item.dataUrl));
      this.revokeLiveTrackThumbUrls(toRevoke);
    },
    async toggleDetWebGpu() {
      if (this.detProviderSwitching) return;
      const wantGpu = this.detActiveProvider !== 'webgpu';
      this.detPreferWebGpu = wantGpu;
      this.detProviderNote = '';
      if (!this.personDetector) return;
      this.detProviderSwitching = true;
      this.personDetector.setPreferWebGpu(wantGpu);
      this.detStatusMsg = wantGpu ? 'GPU切替中...' : 'WASM切替中...';
      try {
        await this.personDetector.warmup();
        if (!this.isComponentDestroyed && this.personDetector) {
          this.detActiveProvider = this.personDetector.provider || 'wasm';
          if (wantGpu && this.detActiveProvider !== 'webgpu') {
            this.detPreferWebGpu = false;
            this.detProviderNote = this.personDetector.lastFallbackReason || 'WebGPU利用不可';
            this.detStatusMsg = 'GPU不可 (WASM継続)';
          } else {
            this.detStatusMsg = '';
          }
        }
      } finally {
        if (!this.isComponentDestroyed) {
          this.detProviderSwitching = false;
        }
      }
    },
    resetMotTracks() {
      if (this.motTracker) this.motTracker.reset();
      this.detTracks = [];
      this.detPersonBoxes = [];
      this.needsUpdate = true;
    },
    togglePersonDetection() {
      this.isPersonDetEnabled = !this.isPersonDetEnabled;
      if (this.isPersonDetEnabled) {
        if (!this.detExtractor) this.detExtractor = new FrameExtractor();
        if (!this.personDetector) this.personDetector = new PersonDetector({ preferWebGpu: this.detPreferWebGpu });
        this.personDetector.setPreferWebGpu(this.detPreferWebGpu);
        if (!this.motTracker) this.motTracker = new MultiObjectTracker();
        this.motTracker.reset();
        this.detStatusMsg = 'モデル読込中...';
        this.detFpsTimes = [];
        this.lastDetRunAt = 0;
        this.detBusy = false;
        this.personDetector.warmup().then(ok => {
          if (!this.isComponentDestroyed && this.isPersonDetEnabled) {
            this.detActiveProvider = (this.personDetector && this.personDetector.provider) || 'wasm';
            this.detStatusMsg = ok ? '' : 'モデル読込失敗';
            this.needsUpdate = true;
          }
        });
        // 出演者が1人の作品では DET ON 時に自動でその出演者をロック（アイコン表示＋シーク復帰も有効化）
        if (Array.isArray(this.castActors) && this.castActors.length === 1) {
          const pk = this.doubleAngle ? this.activePane : 'left';
          if (this.paneTargets && this.paneTargets[pk] && this.paneTargets[pk].state === TRACK_STATE.UNSELECTED) {
            this.selectFunCastActor(this.castActors[0]);
          }
        }
        this.needsUpdate = true;
      } else {
        this.stopPersonDetection(false);
      }
    },
    stopPersonDetection(disposeWorker = false) {
      this.detPersonBoxes = [];
      this.detTracks = [];
      this.revokeLiveTrackThumbUrls(this.liveTrackThumbs);
      this.liveTrackThumbs = [];
      this.clickCandidates = [];
      this.funPersonPreview = null;
      this.detInferMs = 0;
      this.detFps = 0;
      this.detStatusMsg = '';
      this.detFpsTimes = [];
      this.detBusy = false;
      if (this.motTracker) this.motTracker.reset();
      if (this.paneTargets) {
        this.paneTargets.left.reset();
        this.paneTargets.right.reset();
        this.syncAdaptedCounts();
        this.paneCamCtrl.left.reset();
        this.paneCamCtrl.right.reset();
        this.paneTargetRegion = { left: null, right: null };
        this.paneTrackZoomScale = { left: 1.0, right: 1.0 };
        this.paneFaceAnchor = { left: null, right: null };
        this.panePartCache = { left: null, right: null };
        if (this.vr && !this.isFovZoomMode) {
          if (this.vr.controls) this.vr.controls.enableZoom = true;
          if (this.vr.controlsRight) this.vr.controlsRight.enableZoom = true;
        }
        this.syncFunTrackingUi();
      }
      this.clearDetOverlay();
      if (disposeWorker && this.personDetector) {
        this.personDetector.dispose();
        this.personDetector = null;
      }
    },
    clearDetOverlay() {
      const ov = this.$refs.detOverlayCanvas;
      if (ov) {
        const ctx = ov.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, ov.width, ov.height);
      }
      if (!this.showDetMinimap) {
        const mm = this.$refs.detMinimapCanvas;
        if (mm) {
          const ctx = mm.getContext('2d');
          if (ctx) ctx.clearRect(0, 0, mm.width, mm.height);
        }
      }
    },
    async updateMinimapPreview(video) {
      if (!this.showDetMinimap || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      if (this._minimapPreviewBusy) return;
      const now = performance.now();
      const minGap = video.videoWidth >= 5000 ? 180 : 100;
      if (this._lastMinimapPreviewAt && now - this._lastMinimapPreviewAt < minGap) return;
      this._lastMinimapPreviewAt = now;
      const mm = this.$refs.detMinimapCanvas;
      if (!mm) return;
      const ctx = mm.getContext('2d');
      if (!ctx) return;
      if (this.detExtractor && typeof this.detExtractor.extractLeftEyeBitmap === 'function') {
        this._minimapPreviewBusy = true;
        try {
          const res = await this.detExtractor.extractLeftEyeBitmap(video, mm.width, mm.height);
          if (res && res.bitmap && !this.isComponentDestroyed && this.showDetMinimap) {
            ctx.drawImage(res.bitmap, 0, 0, mm.width, mm.height);
            this.drawMinimapCameraViews(ctx, mm.width, mm.height);
          }
          if (res && res.bitmap) {
            try { res.bitmap.close(); } catch (e) {}
          }
        } finally {
          this._minimapPreviewBusy = false;
        }
        return;
      }
      const eyeW = video.videoWidth * 0.5;
      ctx.drawImage(video, 0, 0, eyeW, video.videoHeight, 0, 0, mm.width, mm.height);
      this.drawMinimapCameraViews(ctx, mm.width, mm.height);
    },
    drawMinimapCameraViews(ctx, mw, mh) {
      if (!this.vr) return;
      const drawCamView = (cam, color, label) => {
        if (!cam) return;
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
        const center = directionToLeftEyeImage(dir, this.vrProjectionMode);
        if (!center.inBounds) return;
        const halfV = ((cam.fov * 0.5) * Math.PI) / 180;
        const halfH = Math.atan(Math.tan(halfV) * Math.max(0.5, cam.aspect || 1));
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion).normalize();
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion).normalize();
        const corners = [
          [-1, -1], [1, -1], [1, 1], [-1, 1]
        ].map(([sx, sy]) => {
          const v = dir.clone()
            .addScaledVector(right, Math.tan(halfH) * sx)
            .addScaledVector(up, Math.tan(halfV) * sy)
            .normalize();
          const pt = directionToLeftEyeImage(v, this.vrProjectionMode);
          return [pt.x * mw, pt.y * mh];
        });
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(corners[0][0], corners[0][1]);
        for (let i = 1; i < corners.length; i++) ctx.lineTo(corners[i][0], corners[i][1]);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(center.x * mw, center.y * mh, 3, 0, Math.PI * 2);
        ctx.fill();
        if (label) {
          ctx.font = 'bold 10px sans-serif';
          ctx.fillText(label, center.x * mw + 4, center.y * mh - 3);
        }
        ctx.restore();
      };
      drawCamView(this.vr.camera, '#38bdf8', this.doubleAngle ? 'L' : '');
      if (this.doubleAngle && this.vr.cameraRight) {
        drawCamView(this.vr.cameraRight, '#f59e0b', 'R');
      }
    },
    async runPersonDetectionStep(video) {
      if (!this.isPersonDetEnabled || this.detBusy || this.detProviderSwitching || !video || video.readyState < 2) return;
      const now = performance.now();
      if (now - (this.lastDetRunAt || 0) < this.detIntervalMs) return;
      if (!this.detExtractor || !this.personDetector) return;

      this.lastDetRunAt = now;
      this.detBusy = true;
      try {
        // 非同期 ImageBitmap 抽出でメインスレッドの 8K 動画同期リードバックを完全に回避
        const asyncFrame = await this.detExtractor.extractLeftEyeBitmap(video, 512, 512);
        if (this.isComponentDestroyed || !this.isPersonDetEnabled) {
          if (asyncFrame && asyncFrame.bitmap) {
            try { asyncFrame.bitmap.close(); } catch (e) {}
          }
          return;
        }

        let boxes = null;
        let mediaTime = video.currentTime || 0;
        const t0 = performance.now();

        if (asyncFrame && asyncFrame.bitmap) {
          mediaTime = asyncFrame.mediaTime;
          if (this.showDetMinimap) {
            this.drawDetMinimap(asyncFrame.bitmap);
          }
          boxes = await this.personDetector.detectBitmap(asyncFrame.bitmap, 0.28, 0.62);
        } else {
          const full = this.detExtractor.extractLeftEyeFull(video, 512, 512);
          if (!full) return;
          mediaTime = full.mediaTime;
          if (this.showDetMinimap) {
            this.drawDetMinimap(full.canvas);
          }
          boxes = await this.personDetector.detect(full.canvas, 0.28, 0.62);
        }

        if (this.isComponentDestroyed || !this.isPersonDetEnabled) return;
        this.detStatusMsg = '';
        this.detActiveProvider = this.personDetector.provider || 'wasm';
        this.detInferMs = Math.round(performance.now() - t0);
        if (Array.isArray(boxes)) {
          this.detPersonBoxes = boxes.slice().sort((a, b) => (a.x1 + a.x2) - (b.x1 + b.x2));
          if (!this.motTracker) this.motTracker = new MultiObjectTracker();
          this.detTracks = this.motTracker.update(boxes, mediaTime, this.vrProjectionMode);

          // Step 3: ペイン別の顔照合(Re-ID) + 状態遷移 + 中央追従ターゲット更新
          // ダブルアングル時は両ペイン同時Re-IDによる負荷倍増・カクつきを防ぐため交互に実行
          const panesToRun = this.doubleAngle ? ['left', 'right'] : ['left'];
          const tStep = performance.now();
          let verifyPane = null;
          if (this.doubleAngle && this.detTracks.length > 0) {
            const hasL = this.paneTargets.left.refEmbeddings.length > 0;
            const hasR = this.paneTargets.right.refEmbeddings.length > 0;
            if (hasL && hasR) {
              verifyPane = this._nextVerifyPane === 'right' ? 'right' : 'left';
              this._nextVerifyPane = verifyPane === 'left' ? 'right' : 'left';
            } else if (hasL) {
              verifyPane = 'left';
            } else if (hasR) {
              verifyPane = 'right';
            }
          }
          // 部位推定もダブルアングル時は1ティックに1ペインへ交互割当し、Pose/ONNXの同時実行スパイクを回避
          const partPaneThisTick = this.doubleAngle
            ? (this._nextPartPane === 'right' ? 'right' : 'left')
            : 'left';
          if (this.doubleAngle) {
            this._nextPartPane = partPaneThisTick === 'left' ? 'right' : 'left';
          }
          for (let pi = 0; pi < panesToRun.length; pi++) {
            const pk = panesToRun[pi];
            const tm = this.paneTargets[pk];
            const shouldVerify = this.doubleAngle ? (pk === verifyPane) : (tm.refEmbeddings.length > 0 && this.detTracks.length > 0);
            if (shouldVerify) {
              await tm.verifyFaces(video, this.detExtractor, this.detTracks, tStep, this.vrProjectionMode);
              this.syncAdaptedCounts();
            }
            const confirmed = tm.step(this.detTracks, tStep);
            if (confirmed) {
              this.paneTargetRegion[pk] = this.computePaneTargetRegion(pk, confirmed, tStep);
              this.paneTargetRegionTime[pk] = mediaTime;
              const mode = (this.paneTrackMode && this.paneTrackMode[pk]) || 'body';
              if (mode === 'body') {
                this.updatePaneFaceAnchor(video, pk, confirmed, tStep);
              } else if (!this.doubleAngle || pk === partPaneThisTick) {
                this.updatePanePartEstimate(video, pk, confirmed, tStep);
              }
            } else {
              this.paneTargetRegion[pk] = null;
            }
          }
          this.updateLiveTrackThumbs(video, tStep);
          this.syncFunTrackingUi();
        }
        const tDone = performance.now();
        if (!Array.isArray(this.detFpsTimes)) this.detFpsTimes = [];
        this.detFpsTimes.push(tDone);
        while (this._detFpsTimes && this._detFpsTimes.length > 0) this._detFpsTimes.pop();
        while (this.detFpsTimes.length > 0 && tDone - this.detFpsTimes[0] > 3000) {
          this.detFpsTimes.shift();
        }
        if (this.detFpsTimes.length >= 2) {
          const span = (this.detFpsTimes[this.detFpsTimes.length - 1] - this.detFpsTimes[0]) / 1000;
          this.detFps = span > 0 ? Number(((this.detFpsTimes.length - 1) / span).toFixed(1)) : 0;
        }
        this.needsUpdate = true;
      } catch (err) {
        console.warn('[FunPlayer] person detection step error:', err);
        this.detStatusMsg = '推論エラー';
      } finally {
        this.detBusy = false;
      }
    },
    hasValidPartForMode(cache, trackId, mode, nowMs, maxAge = 2500) {
      if (mode === 'body') return true;
      if (!cache || cache.trackId !== trackId || !cache.parts || !cache.partAt) return false;
      const p = cache.parts;
      const at = cache.partAt;
      const faceOk = Boolean(p.faceBox && (nowMs - (at.face || 0)) < maxAge);
      const poseOk = Boolean(p.poseLandmarks && (nowMs - (at.pose || 0)) < maxAge);
      const bustOk = Boolean(p.bustBox && (nowMs - (at.bust || 0)) < maxAge);
      const vzoneOk = Boolean(p.vzoneBox && (nowMs - (at.vzone || 0)) < maxAge);
      if (mode === 'face' || mode === 'mouth') return faceOk;
      if (mode === 'bust') return bustOk || poseOk;
      if (mode === 'vzone') return vzoneOk || poseOk;
      if (mode === 'torso') return bustOk || vzoneOk || poseOk;
      if (mode === 'busttop') return poseOk;
      if (mode === 'upper') return poseOk || vzoneOk;
      return false;
    },
    getFreshPartsFromCache(cache, trackId, nowMs, maxAge = 2500) {
      if (!cache || cache.trackId !== trackId || !cache.parts || !cache.partAt) return {};
      const p = cache.parts;
      const at = cache.partAt;
      const out = {};
      if (p.faceBox && (nowMs - (at.face || 0)) < maxAge) {
        out.faceBox = p.faceBox;
        if (p.faceKeypoints) out.faceKeypoints = p.faceKeypoints;
      }
      if (p.poseLandmarks && (nowMs - (at.pose || 0)) < maxAge) out.poseLandmarks = p.poseLandmarks;
      if (p.bustBox && (nowMs - (at.bust || 0)) < maxAge) out.bustBox = p.bustBox;
      if (p.vzoneBox && (nowMs - (at.vzone || 0)) < maxAge) out.vzoneBox = p.vzoneBox;
      return out;
    },
    computePaneTargetRegion(pk, confirmed, nowMs) {
      const mode = (this.paneTrackMode && this.paneTrackMode[pk]) || 'body';
      if (mode === 'body') {
        return this.buildFaceAnchoredRegion(pk, confirmed, nowMs);
      }
      const cache = this.panePartCache && this.panePartCache[pk];
      const pendingAt = (this.panePendingModeBoost && this.panePendingModeBoost[pk]) || 0;
      const hasValid = this.hasValidPartForMode(cache, confirmed.id, mode, nowMs, 2500);
      if (pendingAt > 0 && !hasValid) {
        if ((nowMs - pendingAt) < 550 && this.paneTargetRegion && this.paneTargetRegion[pk]) {
          // モード切替直後の実部位取得待ち（最大550ms）は仮フォールバックへ先走りせず現画角を保持
          return this.paneTargetRegion[pk];
        }
        if (this.panePendingModeBoost) this.panePendingModeBoost[pk] = 0;
      }
      const parts = this.getFreshPartsFromCache(cache, confirmed.id, nowMs, 2500);
      if (mode === 'busttop' && !parts.faceBox) {
        const tm = this.paneTargets && this.paneTargets[pk];
        const stat = tm && tm.trackFaceStats && tm.trackFaceStats.get(confirmed.id);
        if (stat && stat.faceBox && (nowMs - (stat.lastSeenAt || 0)) < 2500) {
          parts.reidFaceBox = stat.faceBox;
          if (Array.isArray(stat.landmarks) && stat.landmarks.length >= 3) {
            const e0 = stat.landmarks[0];
            const e1 = stat.landmarks[1];
            const ns = stat.landmarks[2];
            if (e0 && e1 && ns && Number.isFinite(e0.x) && Number.isFinite(e1.x) && Number.isFinite(ns.x)) {
              const eyeSpan = Math.max(0.05, Math.abs(e1.x - e0.x));
              parts.faceYawRatio = Math.max(-0.6, Math.min(0.6, (ns.x - (e0.x + e1.x) * 0.5) / eyeSpan));
            }
          }
        }
      }
      const region = computeFrameRegion(mode, confirmed, parts, { cupSize: this.actorCupSize });
      return region || this.buildFaceAnchoredRegion(pk, confirmed, nowMs);
    },
    async updatePanePartEstimate(video, pk, confirmed, nowMs, force = false) {
      if (!video || !this.detExtractor || !confirmed || !confirmed.box) return;
      const mode = (this.paneTrackMode && this.paneTrackMode[pk]) || 'body';
      if (mode === 'body') return;
      if (!this.panePartBusy) this.panePartBusy = { left: false, right: false };
      if (this.panePartBusy[pk]) return;
      // ダブルアングル時は両ペインの Pose / ONNX 同時実行を防ぎ、描画フレームのカクつきを抑制
      if (!force && this._partEstimateGlobalBusy) return;
      const prev = this.panePartCache && this.panePartCache[pk];
      const baseIntervalMs = (mode === 'face' || mode === 'mouth') ? 220 : 280;
      const minIntervalMs = this.doubleAngle ? (baseIntervalMs + 60) : baseIntervalMs;
      if (!force && prev && prev.trackId === confirmed.id && prev.lastMode === mode && (nowMs - (prev.lastTriedAt || 0)) < minIntervalMs) return;

      this.panePartBusy[pk] = true;
      this._partEstimateGlobalBusy = true;
      try {
        if (!this.panePartEstimators) {
          this.panePartEstimators = { left: new PartEstimator(), right: new PartEstimator() };
        }
        const est = this.panePartEstimators[pk];
        const viewCtx = ((mode === 'bust' || mode === 'vzone') && this._bustViewSnaps && this._bustViewSnaps[pk]) ? this._bustViewSnaps[pk] : null;
        const parts = await est.estimate(video, this.detExtractor, confirmed, mode, nowMs, viewCtx);
        if (this.isComponentDestroyed) return;
        const tDone = performance.now();
        if (!this.panePartCache) this.panePartCache = { left: null, right: null };

        const cur = (prev && prev.trackId === confirmed.id && prev.parts && prev.partAt)
          ? prev
          : { trackId: confirmed.id, parts: {}, partAt: {}, lastTriedAt: 0, lastMode: mode };

        // 検出できた部位のみを共通キャッシュへマージ（未検出で既存キャッシュを消さない）
        if (parts && parts.faceBox) {
          let fb = parts.faceBox;
          if (cur.parts.faceBox && (tDone - (cur.partAt.face || 0)) < 900) {
            const a = 0.55;
            const pb = cur.parts.faceBox;
            fb = {
              ...fb,
              x1: pb.x1 + (fb.x1 - pb.x1) * a,
              y1: pb.y1 + (fb.y1 - pb.y1) * a,
              x2: pb.x2 + (fb.x2 - pb.x2) * a,
              y2: pb.y2 + (fb.y2 - pb.y2) * a
            };
          }
          cur.parts.faceBox = fb;
          if (parts.faceKeypoints) cur.parts.faceKeypoints = parts.faceKeypoints;
          cur.partAt.face = tDone;
          if (!this.paneFaceAnchor) this.paneFaceAnchor = { left: null, right: null };
          this.paneFaceAnchor[pk] = {
            trackId: confirmed.id,
            cx: (fb.x1 + fb.x2) * 0.5,
            cy: (fb.y1 + fb.y2) * 0.5,
            at: tDone
          };
        }
        if (parts && parts.poseLandmarks) {
          cur.parts.poseLandmarks = parts.poseLandmarks;
          cur.partAt.pose = tDone;
        }
        if (parts && parts.bustBox) {
          cur.parts.bustBox = parts.bustBox;
          cur.partAt.bust = tDone;
        }
        if (parts && parts.vzoneBox) {
          cur.parts.vzoneBox = parts.vzoneBox;
          cur.partAt.vzone = tDone;
        }
        cur.lastTriedAt = tDone;
        cur.lastMode = mode;
        this.panePartCache[pk] = cur;

        const hasValidNow = this.hasValidPartForMode(cur, confirmed.id, mode, tDone, 2500);
        if (hasValidNow && this.panePendingModeBoost && this.panePendingModeBoost[pk] > 0) {
          this.panePendingModeBoost[pk] = 0;
          if (this.paneCamCtrl && this.paneCamCtrl[pk]) {
            this.paneCamCtrl[pk].triggerModeSwitchBoost(500);
          }
        }

        const tm = this.paneTargets && this.paneTargets[pk];
        if (tm && tm.targetTrackId === confirmed.id && tm.state === TRACK_STATE.TRACKING && this.paneTrackMode[pk] === mode) {
          this.paneTargetRegion[pk] = this.computePaneTargetRegion(pk, confirmed, tDone);
          this.needsUpdate = true;
        }
      } catch (e) {
        // ignore transient part estimation errors
      } finally {
        this.panePartBusy[pk] = false;
        this._partEstimateGlobalBusy = false;
      }
    },
    buildFaceAnchoredRegion(pk, confirmed, nowMs) {
      const b = confirmed.box;
      const bw = Math.max(0.02, b.x2 - b.x1);
      const bh = Math.max(0.02, b.y2 - b.y1);
      const isUpright = bh >= bw * 0.85;
      const anchor = this.paneFaceAnchor && this.paneFaceAnchor[pk];
      if (
        isUpright &&
        anchor &&
        anchor.trackId === confirmed.id &&
        (nowMs - anchor.at) < 1500 &&
        anchor.cx >= b.x1 - 0.05 &&
        anchor.cx <= b.x2 + 0.05
      ) {
        // 人物が縦向きの場合は手足の広がりによる左右ズレを防ぎ、顔のX座標を中心に据える
        const halfW = Math.min(bw * 0.5, bh * 0.35);
        return {
          x1: Math.max(0, anchor.cx - halfW),
          y1: b.y1,
          x2: Math.min(1, anchor.cx + halfW),
          y2: b.y2
        };
      }
      return b;
    },
    async updatePaneFaceAnchor(video, pk, confirmed, nowMs) {
      if (!video || !this.detExtractor || !confirmed || !confirmed.box) return;
      if (!this.paneFaceAnchorBusy) this.paneFaceAnchorBusy = { left: false, right: false };
      if (this.paneFaceAnchorBusy[pk]) return;
      const b = confirmed.box;
      const bw = Math.max(0.02, b.x2 - b.x1);
      const bh = Math.max(0.02, b.y2 - b.y1);
      if (bh < bw * 0.85) return; // 横向き姿勢は全身中心を使用
      const prev = this.paneFaceAnchor && this.paneFaceAnchor[pk];
      if (prev && prev.trackId === confirmed.id && (nowMs - prev.at) < 220) return;

      this.paneFaceAnchorBusy[pk] = true;
      try {
        // 対象人物の上部60%から非同期 ImageBitmap で顔位置を高速検出（メインスレッド負荷ゼロ）
        const headRegion = {
          x1: b.x1,
          y1: b.y1,
          x2: b.x2,
          y2: b.y1 + bh * 0.60
        };
        const roi = await this.detExtractor.extractLeftEyeRoiBitmap(video, headRegion, 0.12, 360);
        if (!roi || !roi.bitmap) return;
        const dets = await detectFacesWithYuNetBitmap(roi.bitmap, 0.46, 0.35);
        if (!Array.isArray(dets) || dets.length === 0 || this.isComponentDestroyed) return;

        // 最も信頼度・面積の大きい顔を採用
        let best = dets[0];
        let bestScore = -1;
        for (let i = 0; i < dets.length; i++) {
          const fb = dets[i].boundingBox;
          const area = fb ? fb.width * fb.height : 0;
          const sc = (dets[i].score || 0.5) * Math.sqrt(Math.max(1, area));
          if (sc > bestScore) {
            bestScore = sc;
            best = dets[i];
          }
        }
        const fb = best.boundingBox;
        if (!fb) return;
        const localCx = (fb.originX + fb.width * 0.5) / roi.outW;
        const localCy = (fb.originY + fb.height * 0.5) / roi.outH;
        const rb = roi.roiBox;
        const faceCx = rb.x1 + localCx * (rb.x2 - rb.x1);
        const faceCy = rb.y1 + localCy * (rb.y2 - rb.y1);

        if (!this.paneFaceAnchor) this.paneFaceAnchor = { left: null, right: null };
        const tDone = performance.now();
        this.paneFaceAnchor[pk] = {
          trackId: confirmed.id,
          cx: Math.max(0, Math.min(1, faceCx)),
          cy: Math.max(0, Math.min(1, faceCy)),
          at: tDone
        };
        // 同一ターゲット追従中なら即座に顔中心アンカーを反映
        const tm = this.paneTargets && this.paneTargets[pk];
        if (tm && tm.targetTrackId === confirmed.id && tm.state === TRACK_STATE.TRACKING) {
          this.paneTargetRegion[pk] = this.buildFaceAnchoredRegion(pk, confirmed, tDone);
          this.needsUpdate = true;
        }
      } catch (e) {
        // ignore transient face anchor errors
      } finally {
        this.paneFaceAnchorBusy[pk] = false;
      }
    },
    drawDetMinimap(fullLeftEyeCanvas) {
      if (!this.showDetMinimap) return;
      const mm = this.$refs.detMinimapCanvas;
      if (!mm || !fullLeftEyeCanvas) return;
      const ctx = mm.getContext('2d');
      if (!ctx) return;
      const mw = mm.width;
      const mh = mm.height;
      ctx.clearRect(0, 0, mw, mh);
      ctx.drawImage(fullLeftEyeCanvas, 0, 0, mw, mh);

      // 現在の表示カメラの視線中心・視野角をミニマップ上に可視化
      this.drawMinimapCameraViews(ctx, mw, mh);

      // Step 2: MOT Track ID 別カラー + 密集/交差警告付き描画 (画面外も含む全員)
      for (let i = 0; i < this.detTracks.length; i++) {
        const tr = this.detTracks[i];
        const b = tr.box;
        const x = b.x1 * mw;
        const y = b.y1 * mh;
        const bw = (b.x2 - b.x1) * mw;
        const bh = (b.y2 - b.y1) * mh;
        const color = tr.isCrowded ? '#f59e0b' : this.getTrackColor(tr.id);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = tr.isCrowded ? 2 : 1.5;
        if (tr.isCrowded) ctx.setLineDash([4, 2]);
        ctx.strokeRect(x, y, bw, bh);
        ctx.setLineDash([]);
        const label = tr.isCrowded ? `#${tr.id} ⚠` : `#${tr.id} ${Math.round(tr.score * 100)}%`;
        ctx.font = 'bold 9px sans-serif';
        const tw = ctx.measureText(label).width + 6;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fillRect(x, Math.max(0, y - 12), tw, 12);
        ctx.fillStyle = color;
        ctx.fillText(label, x + 3, Math.max(9, y - 3));
        ctx.restore();
      }

      // Step 4: 選択中パーツ領域（顔/口/バスト/Vゾーン等）をミニマップ上に破線ハイライト表示
      const panes = this.doubleAngle ? ['left', 'right'] : ['left'];
      for (let pi = 0; pi < panes.length; pi++) {
        const pk = panes[pi];
        const reg = this.paneTargetRegion && this.paneTargetRegion[pk];
        if (!reg) continue;
        const pCol = pk === 'right' ? '#fbbf24' : '#22d3ee';
        ctx.save();
        ctx.strokeStyle = pCol;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(
          reg.x1 * mw,
          reg.y1 * mh,
          (reg.x2 - reg.x1) * mw,
          (reg.y2 - reg.y1) * mh
        );
        ctx.setLineDash([]);
        if (reg.source) {
          const rx = reg.x1 * mw;
          const ry = reg.y1 * mh;
          const srcLabel = this.doubleAngle ? `${pk === 'right' ? 'R' : 'L'}:${reg.source}` : reg.source;
          ctx.font = 'bold 8px sans-serif';
          const stw = ctx.measureText(srcLabel).width + 5;
          const sly = (ry + 11 > mh) ? Math.max(0, ry - 11) : Math.min(mh - 11, ry + (reg.y2 - reg.y1) * mh);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.fillRect(Math.min(mw - stw, Math.max(0, rx)), sly, stw, 10);
          ctx.fillStyle = pCol;
          ctx.fillText(srcLabel, Math.min(mw - stw, Math.max(0, rx)) + 2.5, sly + 8);
        }
        ctx.restore();
      }
    },
    captureBustViewSnapshots(totalW, totalH, leftW, rightX, rightW) {
      if (!this.vr || !this.vr.renderer || !this.vr.renderer.domElement) return;
      const now = performance.now();
      const needL = this.paneTrackMode && (this.paneTrackMode.left === 'bust' || this.paneTrackMode.left === 'vzone');
      const needR = this.doubleAngle && this.paneTrackMode && (this.paneTrackMode.right === 'bust' || this.paneTrackMode.right === 'vzone');
      if (!needL && !needR) return;
      const minGap = (needL && needR) ? 200 : 300;
      if (this._lastBustViewSnapAt && now - this._lastBustViewSnapAt < minGap) return;
      this._lastBustViewSnapAt = now;
      if (!this._bustViewCanvases) this._bustViewCanvases = {};
      if (!this._bustViewSnaps) this._bustViewSnaps = { left: null, right: null };

      const src = this.vr.renderer.domElement;
      const snapPane = (pk, sx, sw, cam) => {
        if (!cam || sw < 16 || totalH < 16) return;
        let c = this._bustViewCanvases[pk];
        if (!c) {
          c = document.createElement('canvas');
          c.width = 320;
          c.height = 320;
          this._bustViewCanvases[pk] = c;
        }
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(src, sx, 0, sw, totalH, 0, 0, 320, 320);
        // カメラ状態のスナップショット（非同期推論中の移動ズレを防止）
        const camSnap = cam.clone();
        camSnap.updateMatrixWorld();
        this._bustViewSnaps[pk] = {
          canvas: c,
          camera: camSnap,
          projectionMode: this.vrProjectionMode,
          capturedAt: now
        };
      };

      if (needL && needR) {
        const target = this._nextSnapPane === 'right' ? 'right' : 'left';
        this._nextSnapPane = target === 'left' ? 'right' : 'left';
        if (target === 'left') snapPane('left', 0, leftW, this.vr.camera);
        else snapPane('right', rightX, rightW, this.vr.cameraRight);
      } else if (needL) {
        snapPane('left', 0, leftW, this.vr.camera);
      } else if (needR) {
        snapPane('right', rightX, rightW, this.vr.cameraRight);
      }
    },
    drawDetOverlay(w, h, leftW, rightX, rightW) {
      const ov = this.$refs.detOverlayCanvas;
      if (!ov) return;
      if (ov.width !== w || ov.height !== h) {
        ov.width = w;
        ov.height = h;
      }
      const ctx = ov.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      const hasAnyRegion = Boolean(this.paneTargetRegion && (this.paneTargetRegion.left || this.paneTargetRegion.right));
      if (!this.isPersonDetEnabled || !this.showDetOverlay || (this.detTracks.length === 0 && !hasAnyRegion)) return;

      const drawForViewport = (cam, vpX, vpW, vpH, pk) => {
        if (!cam || vpW <= 0 || vpH <= 0) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(vpX, 0, vpW, vpH);
        ctx.clip();

        const projectPoint = (u, v) => {
          const sp = leftEyeImageToSpherePoint(u, v, this.vrProjectionMode);
          // カメラローカル空間で前面 (z < -1) にある点のみ投影（背面反転による飛びを防止）
          const local = sp.clone().applyMatrix4(cam.matrixWorldInverse);
          if (local.z >= -1) return null;
          const proj = sp.project(cam);
          if (!Number.isFinite(proj.x) || !Number.isFinite(proj.y)) return null;
          return {
            x: vpX + (proj.x * 0.5 + 0.5) * vpW,
            y: (-proj.y * 0.5 + 0.5) * vpH
          };
        };

        for (let i = 0; i < this.detTracks.length; i++) {
          const tr = this.detTracks[i];
          const b = tr.box;
          const color = tr.isCrowded ? '#f59e0b' : this.getTrackColor(tr.id);
          const steps = 8;
          const perimeter = [];
          for (let s = 0; s < steps; s++) perimeter.push([b.x1 + ((b.x2 - b.x1) * s) / steps, b.y1]);
          for (let s = 0; s < steps; s++) perimeter.push([b.x2, b.y1 + ((b.y2 - b.y1) * s) / steps]);
          for (let s = 0; s < steps; s++) perimeter.push([b.x2 - ((b.x2 - b.x1) * s) / steps, b.y2]);
          for (let s = 0; s < steps; s++) perimeter.push([b.x1, b.y2 - ((b.y2 - b.y1) * s) / steps]);

          const projected = perimeter.map(([u, v]) => projectPoint(u, v));
          const visiblePts = projected.filter(Boolean);
          if (visiblePts.length < 3) continue;

          ctx.strokeStyle = color;
          ctx.lineWidth = tr.isCrowded ? 2.5 : 2;
          ctx.setLineDash(tr.isCrowded ? [6, 4] : []);
          ctx.beginPath();
          let started = false;
          for (let k = 0; k <= projected.length; k++) {
            const pt = projected[k % projected.length];
            if (!pt) {
              started = false;
              continue;
            }
            if (!started) {
              ctx.moveTo(pt.x, pt.y);
              started = true;
            } else {
              ctx.lineTo(pt.x, pt.y);
            }
          }
          ctx.stroke();
          ctx.setLineDash([]);

          const topCenter = projectPoint((b.x1 + b.x2) * 0.5, b.y1);
          let labelPt = topCenter;
          if (!labelPt || labelPt.x < vpX || labelPt.x > vpX + vpW || labelPt.y < 18 || labelPt.y > vpH) {
            labelPt = visiblePts.reduce((best, p) => (p.y < best.y ? p : best), visiblePts[0]);
          }
          const label = tr.isCrowded
            ? `ID#${tr.id} (${Math.round(tr.score * 100)}%) ⚠密集`
            : `ID#${tr.id} (${Math.round(tr.score * 100)}%)`;
          ctx.font = 'bold 12px sans-serif';
          const tw = ctx.measureText(label).width + 10;
          const lx = Math.max(vpX + 2, Math.min(vpX + vpW - tw - 2, labelPt.x - tw * 0.5));
          const ly = Math.max(20, Math.min(vpH - 4, labelPt.y - 4));
          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.fillRect(lx, ly - 18, tw, 18);
          ctx.fillStyle = color;
          ctx.fillText(label, lx + 5, ly - 5);
        }

        // 追従モードの対象領域（顔/口/バスト/Vゾーン/バストトップ等）を水色点線で投影表示
        const reg = this.paneTargetRegion && this.paneTargetRegion[pk];
        if (reg) {
          const steps = 8;
          const rPerim = [];
          for (let s = 0; s < steps; s++) rPerim.push([reg.x1 + ((reg.x2 - reg.x1) * s) / steps, reg.y1]);
          for (let s = 0; s < steps; s++) rPerim.push([reg.x2, reg.y1 + ((reg.y2 - reg.y1) * s) / steps]);
          for (let s = 0; s < steps; s++) rPerim.push([reg.x2 - ((reg.x2 - reg.x1) * s) / steps, reg.y2]);
          for (let s = 0; s < steps; s++) rPerim.push([reg.x1, reg.y2 - ((reg.y2 - reg.y1) * s) / steps]);
          const rProj = rPerim.map(([u, v]) => projectPoint(u, v));
          const rVisible = rProj.filter(Boolean);
          if (rVisible.length >= 3) {
            ctx.strokeStyle = '#22d3ee';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            let started = false;
            for (let k = 0; k <= rProj.length; k++) {
              const pt = rProj[k % rProj.length];
              if (!pt) {
                started = false;
                continue;
              }
              if (!started) {
                ctx.moveTo(pt.x, pt.y);
                started = true;
              } else {
                ctx.lineTo(pt.x, pt.y);
              }
            }
            ctx.stroke();
            ctx.setLineDash([]);

            if (reg.source) {
              const botCenter = projectPoint((reg.x1 + reg.x2) * 0.5, reg.y2);
              const lPt = (botCenter && botCenter.x >= vpX && botCenter.x <= vpX + vpW && botCenter.y >= 18 && botCenter.y <= vpH - 4)
                ? botCenter
                : rVisible.reduce((best, p) => (p.y > best.y ? p : best), rVisible[0]);
              const rLabel = this.doubleAngle ? `${pk === 'right' ? 'R' : 'L'}:${reg.source}` : reg.source;
              ctx.font = 'bold 11px sans-serif';
              const rtw = ctx.measureText(rLabel).width + 10;
              const rlx = Math.max(vpX + 2, Math.min(vpX + vpW - rtw - 2, lPt.x - rtw * 0.5));
              const rly = Math.max(18, Math.min(vpH - 4, lPt.y + 18));
              ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
              ctx.fillRect(rlx, rly - 16, rtw, 16);
              ctx.fillStyle = '#22d3ee';
              ctx.fillText(rLabel, rlx + 5, rly - 4);
            }
          }
        }
        ctx.restore();
      };

      if (this.doubleAngle && this.vr.cameraRight) {
        drawForViewport(this.vr.camera, 0, leftW, h, 'left');
        drawForViewport(this.vr.cameraRight, rightX, rightW, h, 'right');
      } else {
        drawForViewport(this.vr.camera, 0, w, h, 'left');
      }
    },
    animate() {
      this.vr.animationId = requestAnimationFrame(this.animate);

      // Flatモード時はWebGLレンダリングおよびVideoTexture転送を行わない
      if (this.viewMode !== 'vr') {
        return;
      }

      // 1. 動画が一時停止中、かつカメラ操作（Controls）も動いていないなら描画をスキップ
      const video = this.$refs.vrVideo;
      const isVideoPlaying = video && !video.paused;
      if (this.stepAutoEnhanceSmoothing()) {
        this.needsUpdate = true;
      }

      // 動画フレーム未更新かつカメラ静止時は重複 WebGL レンダリングをスキップ（高リフレッシュレート環境でのGPU負荷軽減）
      const animNow = performance.now();
      const animDt = Math.min(0.05, Math.max(0.004, (animNow - (this.lastAnimateAt || animNow)) / 1000));
      this.lastAnimateAt = animNow;

      // Step 3: TRACKING 状態のペインに対して仮想カメラを平滑化中央追従
      if (this.isPersonDetEnabled && this.paneTargets) {
        const curMediaTime = video ? (video.currentTime || 0) : 0;
        const stepPaneCam = (pk, cam, ctrl) => {
          const tm = this.paneTargets[pk];
          const cc = this.paneCamCtrl[pk];
          const region = this.paneTargetRegion[pk];
          if (tm && cc && cam && ctrl && tm.state === TRACK_STATE.TRACKING && region) {
            this.syncCameraControllerTuning(cc);
            const zScale = (this.paneTrackZoomScale && this.paneTrackZoomScale[pk]) || 1.0;
            cc.updateTarget(region, this.paneTargetRegionTime[pk], curMediaTime, cam, ctrl, this.vrProjectionMode, this.getPaneFillRatio(pk), zScale);
            if (cc.applySmoothing(cam, ctrl, animDt)) {
              if (pk === (this.doubleAngle ? this.activePane : 'left')) {
                this.currentFov = cam.fov;
                this.currentDistance = Math.round(cam.position.distanceTo(ctrl.target));
              }
              this.needsUpdate = true;
            }
          }
        };
        stepPaneCam('left', this.vr.camera, this.vr.controls);
        if (this.doubleAngle) {
          stepPaneCam('right', this.vr.cameraRight, this.vr.controlsRight);
        }
      }

      if (isVideoPlaying || this.needsUpdate) {
        if (this.vr.controls) this.vr.controls.update();
        if (this.doubleAngle && this.vr.controlsRight) this.vr.controlsRight.update();

        const hasRvfc = Boolean(video && typeof video.requestVideoFrameCallback === 'function');
        const videoFrameUpdated = Boolean(
          isVideoPlaying && (
            hasRvfc
              ? this.vr.hasNewVideoFrame
              : (video.currentTime !== this.vr.lastRenderedVideoTime)
          )
        );
        if (!videoFrameUpdated && !this.needsUpdate) {
          return;
        }
        if (videoFrameUpdated) {
          this.vr.hasNewVideoFrame = false;
          this.vr.lastRenderedVideoTime = video.currentTime;
        }
        if (!this.lensMaskCalibrated && video && video.readyState >= 2) {
          this.calibrateLensMask(video);
        }

        const activeCam = this.getActiveCamera();
        const activeCtrl = this.getActiveControls();
        if (activeCam && activeCtrl) {
          const d = Math.round(activeCam.position.distanceTo(activeCtrl.target));
          if (d !== this.currentDistance) {
            this.currentDistance = d;
          }
        }

        if (!this.vr.renderSize) {
          this.vr.renderSize = new THREE.Vector2();
        }
        const size = this.vr.renderSize;
        this.vr.renderer.getSize(size);
        const w = size.x;
        const h = size.y;

        if (w > 0 && h > 0) {
          if (this.doubleAngle && this.vr.cameraRight) {
            const splitterW = 10;
            const leftW = Math.max(1, Math.floor((w * this.doubleAngleLeftRatio) / 100 - splitterW / 2));
            const rightX = Math.min(w - 1, leftW + splitterW);
            const rightW = Math.max(1, w - rightX);

            this.vr.renderer.setScissorTest(true);
            this.vr.renderer.setScissor(0, 0, w, h);
            this.vr.renderer.setViewport(0, 0, w, h);
            this.vr.renderer.clear();

            this.vr.renderer.setViewport(0, 0, leftW, h);
            this.vr.renderer.setScissor(0, 0, leftW, h);
            const leftAspect = leftW / h;
            if (Math.abs(this.vr.camera.aspect - leftAspect) > 1e-4) {
              this.vr.camera.aspect = leftAspect;
              this.vr.camera.updateProjectionMatrix();
            }
            this.vr.renderer.render(this.vr.scene, this.vr.camera);

            this.vr.renderer.setViewport(rightX, 0, rightW, h);
            this.vr.renderer.setScissor(rightX, 0, rightW, h);
            const rightAspect = rightW / h;
            if (Math.abs(this.vr.cameraRight.aspect - rightAspect) > 1e-4) {
              this.vr.cameraRight.aspect = rightAspect;
              this.vr.cameraRight.updateProjectionMatrix();
            }
            this.vr.renderer.render(this.vr.scene, this.vr.cameraRight);
            this.vr.renderer.setScissorTest(false);
            if (this.isPersonDetEnabled) {
              this.captureBustViewSnapshots(w, h, leftW, rightX, rightW);
              this.drawDetOverlay(w, h, leftW, rightX, rightW);
              this.runPersonDetectionStep(video);
            } else if (this.showDetMinimap) {
              this.updateMinimapPreview(video);
            }
          } else {
            this.vr.renderer.setScissorTest(false);
            this.vr.renderer.setViewport(0, 0, w, h);
            const fullAspect = w / h;
            if (Math.abs(this.vr.camera.aspect - fullAspect) > 1e-4) {
              this.vr.camera.aspect = fullAspect;
              this.vr.camera.updateProjectionMatrix();
            }
            this.vr.renderer.render(this.vr.scene, this.vr.camera);
            if (this.isPersonDetEnabled) {
              this.captureBustViewSnapshots(w, h, w, 0, 0);
              this.drawDetOverlay(w, h, w, 0, 0);
              this.runPersonDetectionStep(video);
            } else if (this.showDetMinimap) {
              this.updateMinimapPreview(video);
            }
          }
        }
        this.needsUpdate = false;
      }
    },
    handleResize() {
      if (this.viewMode !== 'vr') return;
      const container = this.$el;
      if (!container || !this.vr.renderer) return;
      
      // 全画面表示中かどうかを判定
      const isFull = !!document.fullscreenElement;

      let width, height;

      if (isFull) {
        // 全画面時はブラウザの表示領域いっぱいに設定
        width = window.innerWidth;
        height = window.innerHeight;
      } else {
        width = container.clientWidth;
        height = container.clientHeight;
        const maxHeight = window.innerHeight * 0.8;
        if (height > maxHeight) height = maxHeight;
      }
      if (width === 0 || height === 0) return;

      this.vr.renderer.setSize(width, height, false);
      this.vr.camera.aspect = width / height;
      this.vr.camera.updateProjectionMatrix();
      this.needsUpdate = true;
    },

    updateSpriteParams(file) {
      if (!file || !file.thumbnail_parameters) {
        this.spriteConfig = null;
        return;
      }

      const bust = file._thumbVersion ? `?v=${encodeURIComponent(file._thumbVersion)}` : '';
      const thumbnailUrl = '/api_custom/thumbnail/image/' + file.id + bust;
      const parsed = parseThumbnailParams(file.thumbnail_parameters);
      const tileHeight = calculateTileHeight(file, parsed.resolution);

      // --- 画像サイズを取得する処理 ---
      const img = new Image();
      img.crossOrigin = 'Anonymous';
      img.src = thumbnailUrl;
      
      img.onload = () => {
        // 画像全体のサイズを取得
        const fullWidth = img.naturalWidth;
        const fullHeight = img.naturalHeight;

        // 画像サイズから列数・行数を逆算
        const columns = Math.floor(fullWidth / parsed.resolution);
        const rows = Math.floor(fullHeight / tileHeight);

        // 確定した情報を保持
        this.spriteConfig = {
          url: thumbnailUrl,
          duration: file.duration,
          start: parsed.start,
          interval: parsed.interval,
          width: parsed.resolution, // 1コマの幅
          height: tileHeight,       // 1コマの高さ
          columns: columns,         // 計算された列数
          rows: rows,               // 計算された行数
          totalWidth: fullWidth,    // 画像全体の幅
          totalHeight: fullHeight   // 画像全体の高さ
        };
        this._spriteImage = img;
        if (this.isAutoEnhance) {
          this.buildAutoEnhanceTimelineFromSprite(img, this.spriteConfig);
        }
      };

      img.onerror = () => {
        console.error("サムネイル画像の読み込みに失敗しました。");
        this.spriteConfig = null;
      };
    },


    updateThumbnail(e) {
      const seekBar = this.$el.querySelector('.seek-bar');
      const config = this.spriteConfig;
      if (!seekBar || !config || !this.duration) return;

      const rect = seekBar.getBoundingClientRect();
      const parentEl = seekBar.closest('.vr-controls');
      const parentRect = parentEl ? parentEl.getBoundingClientRect() : rect;
      let seekBarPosX = e.clientX - rect.left;
      seekBarPosX = Math.max(0, Math.min(seekBarPosX, rect.width));

      // --- はみ出し防止ロジック ---
      const halfThumbWidth = config.width / 2;
      const barOffsetLeft = rect.left - parentRect.left;
      let displayLeft = barOffsetLeft + seekBarPosX;
      const minLeft = halfThumbWidth + 8;
      const maxLeft = Math.max(minLeft, parentRect.width - halfThumbWidth - 8);
      displayLeft = Math.max(minLeft, Math.min(displayLeft, maxLeft));

      this.hoverTime = parseFloat(seekBarPosX * this.duration / rect.width);
      
      // マウス位置から求めた時間に、スプライトの開始オフセットを考慮
      // 微小な誤差（0.0001）を加えることで、境界での切り捨てミスを防ぐ
      const adjustedTime = Math.max(0, this.hoverTime - config.start);
      const spriteIndex = Math.floor((adjustedTime + 0.0001) / config.interval);

      // 総コマ数を超えないようにガード
      const maxIndex = (config.columns * (config.rows || config.columns)) - 1;
      const safeIndex = Math.max(0, Math.min(spriteIndex, maxIndex));

      const col = safeIndex % config.columns;
      const row = Math.floor(safeIndex / config.columns);

      this.thumbnailStyle = {
        display: 'block',
        left: `${displayLeft}px`,
        width: `${config.width}px`,
        height: `${config.height}px`,
        backgroundImage: `url(${config.url})`,
        // 1コマのサイズ分だけ背景をマイナス方向にずらす
        backgroundPosition: `-${col * config.width}px -${row * config.height}px`,
        // 重要：背景全体のサイズを「1コマの幅 × 列数」に指定して拡大させる
        backgroundSize: `${config.totalWidth}px ${config.totalHeight}px`,
        opacity: 1,
        pointerEvents: 'none'
      };
    },
  }
};
</script>
<style scoped>
@import url('https://fonts.googleapis.com/icon?family=Material+Icons');

.vr-player-wrapper {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 300px;
  background-color: #000;
  overflow: hidden;
}

.vr-canvas-container {
  position: absolute;
  top: 0; left: 0; right: 0; bottom: 0;
  width: 100%; height: 100%;
  background: #000;
  cursor: grab;
}

.vr-canvas-container.is-flat {
  cursor: default;
}

.flat-video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  background: #000;
}

.mode-toggle-btn .mode-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 6px;
  border: 1px solid rgba(255, 255, 255, 0.7);
  border-radius: 4px;
  line-height: 1.2;
}

.vr-canvas {
  display: block;
  width: 100% !important;
  height: 100% !important;
}

.vr-debug-overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 6;
}

/* UIのコンテナ: 透明部分はクリックを透過させる */
.simple-controls {
  position: absolute;
  bottom: 20px;
  left: 20px;
  z-index: 100;
  pointer-events: none; 
}

/* ボタン自体: クリックを有効にする */
.play-btn {
  pointer-events: auto;
  background: rgba(0, 0, 0, 0.6);
  color: white;
  border: 1px solid #fff;
  padding: 10px 20px;
  cursor: pointer;
  border-radius: 4px;
  font-size: 14px;
}

.play-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.vr-loading {
  position: absolute;
  top: 0; left: 0; width: 100%; height: 100%;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,0.8); z-index: 10;
}


.vr-controls {
  position: absolute;
  bottom: 0; left: 0; right: 0;
  padding: 36px 12px 16px;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.8));
  color: white;
  z-index: 100;
  pointer-events: none; /* 透明エリアは透過 */
  transition: opacity 0.5s ease;
}

.vr-controls-hide { opacity: 0; }

.control-row {
  display: flex;
  align-items: center;
  pointer-events: auto; /* UIパーツは操作有効 */
}

/* シークバーの行 */
.seek-bar-row {
  margin-bottom: 10px;
  gap: 10px;
}
.seek-bar::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 16px;
  height: 16px;
}
.seek-bar {
  flex: 1 1 auto;
  min-width: 0;
  cursor: pointer;
  height: 4px;            /* 見た目の高さ */
  padding: 15px 0;        /* 上下に透明な余白を作り、クリック・ホバー判定を広げる */
  margin: -15px 0;        /* 外側への影響を打ち消す */
}

/* ボタンの行 */
.button-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
}
.button-row::-webkit-scrollbar {
  display: none;
}
.ctrl-group {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.ctrl-sep {
  width: 1px;
  height: 20px;
  background: rgba(255, 255, 255, 0.22);
  margin: 0 2px;
  flex-shrink: 0;
}

.ctrl-btn {
  background: transparent;
  color: rgba(248, 250, 252, 0.92);
  border: 1px solid transparent;
  border-radius: 7px;
  min-width: 28px;
  height: 30px;
  padding: 0 4px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.1s ease;
}
.ctrl-btn .material-icons {
  font-size: 20px;
  line-height: 1;
}
.ctrl-btn.is-active {
  color: #22d3ee;
}
.ctrl-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
  border-color: rgba(255, 255, 255, 0.25);
}
.ctrl-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.ctrl-btn.is-stacked {
  flex-direction: column;
  gap: 1px;
  height: 34px;
  padding: 2px 3px;
}
.ctrl-btn.is-stacked .material-icons {
  font-size: 18px;
}
.ctrl-sub-label {
  font-size: 8px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.03em;
}

.vr-badge-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(248, 250, 252, 0.9);
  color: #0f172a;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.1;
}
.ctrl-btn.is-active .vr-badge-pill {
  background: #22d3ee;
  color: #082f49;
}

.ctrl-btn.is-proj-btn {
  padding: 0 5px;
}
.proj-label {
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
}

.ctrl-btn.is-text-btn {
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 0 6px;
}

.ctrl-btn.is-ratio-btn {
  gap: 5px;
  padding: 0 6px;
}
.ctrl-ratio-text {
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}


.time-display {
  font-size: 13px;
  font-family: monospace;
  white-space: nowrap;
  flex-shrink: 0;
}

/* ボリュームバーをスリムに */
.volume-bar {
  width: 56px;
  height: 4px;
  cursor: pointer;
  accent-color: #22d3ee;
  flex-shrink: 0;
}

/* スプライト画像を表示するメインコンテナ */
/* スプライト画像を表示するメインコンテナ */
.thumbnail-preview {
  position: absolute;
  pointer-events: none !important; 
  /* 1. 全体をさらに上に浮かせる (85px から 110px 程度へ) */
  bottom: 110px; 
  left: 0;
  transform: translateX(-50%);
  border: 2px solid rgba(255, 255, 255, 0.8);
  border-radius: 8px;
  z-index: 1000;
  display: none;
  box-sizing: border-box;
  overflow: visible; /* 時間表示を枠外に出すために必須 */
  box-shadow: 0 4px 15px rgba(0, 0, 0, 0.6);
}

/* 時間表示のコンテナ */
.thumbnail-time-container {
  position: absolute;
  /* 2. 画像の下端から少し隙間を空けて配置 (例: -30px) */
  bottom: -32px; 
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  text-align: center;
}

/* 時間テキスト自体のスタイル */
.thumbnail-time {
  background: rgba(0, 0, 0, 0.7); /* 少し濃くして視認性アップ */
  color: #fff;
  padding: 4px 10px; /* 少し大きくして画像に寄せすぎない */
  border-radius: 4px;
  font-size: 14px;
  font-weight: bold;
  font-family: monospace; /* 数字の幅を一定にする[cite: 1] */
}

.loading-overlay {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  display: flex;
  justify-content: center;
  align-items: center;
  background-color: rgba(0, 0, 0, 0.2); /* 軽く暗くする */
  pointer-events: none; /* 下の要素のクリックを邪魔しない */
  z-index: 2000;
}

/* シンプルなスピナーの例 */
.spinner {
  width: 50px;
  height: 50px;
  border: 5px solid rgba(255, 255, 255, 0.3);
  border-top: 5px solid #fff;
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}


.material-icons {
  font-size: 24px; /* アイコンの基本サイズ */
}

.bust-icon-svg {
  display: block;
  width: 24px;
  height: 24px;
}

.zoom-tuning-btn {
  gap: 3px;
  padding: 0 5px;
}

.zoom-ratio-badge {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.zoom-tuning-hud {
  position: absolute;
  bottom: 108px;
  right: 14px;
  z-index: 120;
  width: 328px;
  max-width: calc(100% - 28px);
  max-height: calc(100% - 124px);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(56, 189, 248, 0.35) transparent;
  background: rgba(13, 19, 27, 0.86);
  border: 1px solid rgba(56, 189, 248, 0.34);
  border-radius: 12px;
  padding: 12px 14px;
  color: #e2e8f0;
  font-size: 12px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
}

.zoom-tuning-hud::-webkit-scrollbar {
  width: 5px;
}

.zoom-tuning-hud::-webkit-scrollbar-thumb {
  background: rgba(56, 189, 248, 0.35);
  border-radius: 999px;
}

.zoom-tuning-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.16);
}

.zoom-tuning-title {
  font-weight: 700;
  font-size: 12.5px;
  color: #f8fafc;
  letter-spacing: 0.02em;
}

.zoom-tuning-total {
  margin-left: auto;
  font-weight: 700;
  font-size: 12px;
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.12);
  border: 1px solid rgba(56, 189, 248, 0.3);
  border-radius: 999px;
  padding: 1px 8px;
  font-variant-numeric: tabular-nums;
}

.zoom-tuning-reset {
  background: rgba(30, 41, 59, 0.9);
  border: 1px solid #334155;
  border-radius: 5px;
  color: #cbd5e1;
  font-size: 10.5px;
  font-weight: 600;
  padding: 3px 8px;
  cursor: pointer;
  outline: none;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.zoom-tuning-reset:hover {
  border-color: #38bdf8;
  color: #ffffff;
}

.zoom-tuning-close {
  background: transparent;
  border: 1px solid transparent;
  border-radius: 5px;
  color: #94a3b8;
  font-size: 15px;
  line-height: 1;
  padding: 2px 5px;
  cursor: pointer;
  outline: none;
  transition: all 0.15s ease;
}

.zoom-tuning-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

.zoom-tuning-row {
  margin-bottom: 9px;
}

.zoom-tuning-label {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: #cbd5e1;
  margin-bottom: 3px;
}

.zoom-tuning-label > span:first-child {
  white-space: nowrap;
}

.zoom-tuning-val {
  color: #7dd3fc;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  white-space: nowrap;
}

.zoom-tuning-slider {
  width: 100%;
  height: 4px;
  accent-color: #0ea5e9;
  cursor: pointer;
  margin: 4px 0 2px;
}

.zoom-tuning-limits {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(148, 163, 184, 0.16);
}

.zoom-limit-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 10px;
  color: #94a3b8;
}

.zoom-limit-field input {
  width: 100%;
  background: rgba(9, 14, 21, 0.9);
  border: 1px solid #334155;
  border-radius: 5px;
  color: #f1f5f9;
  font-size: 11px;
  padding: 3px 6px;
  outline: none;
  font-variant-numeric: tabular-nums;
  transition: border-color 0.15s ease;
}

.zoom-limit-field input:focus {
  border-color: #38bdf8;
}

.vr-interaction-layer {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  flex-direction: row;
  width: 100%;
  height: 100%;
}

.vr-interaction-layer.is-resizing {
  user-select: none;
  cursor: col-resize;
}

.vr-pane-overlay {
  height: 100%;
  min-width: 0;
  background: transparent;
  touch-action: none;
}

.vr-split-bar {
  width: 10px;
  flex-shrink: 0;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #0b0e14;
  cursor: col-resize;
  touch-action: none;
}

.vr-split-bar-handle {
  width: 4px;
  height: 48px;
  border-radius: 999px;
  background: #475569;
  transition: background 0.14s ease, height 0.14s ease;
}

.vr-split-bar:hover .vr-split-bar-handle,
.vr-interaction-layer.is-resizing .vr-split-bar-handle {
  background: #00a8e1;
  height: 64px;
}

.face-track-badges {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 1500;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  max-width: calc(100% - 76px);
  pointer-events: none;
}

.face-track-badges > button {
  pointer-events: auto;
}

.track-edge-stack {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 115;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  transition: opacity 0.35s ease;
  pointer-events: none;
}

.track-edge-stack.is-left {
  left: 12px;
}

.track-edge-stack.is-right {
  right: 12px;
}

.track-edge-stack.vr-controls-hide {
  opacity: 0;
  visibility: hidden;
}

.track-edge-dock {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border-radius: 14px;
  background: rgba(13, 19, 27, 0.80);
  border: 1px solid rgba(148, 163, 184, 0.28);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.42);
  pointer-events: auto;
}

.track-edge-stack.vr-controls-hide .track-edge-dock,
.track-edge-stack.vr-controls-hide .track-dock-standalone-btn {
  pointer-events: none;
}

.track-dock-standalone-btn {
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 12px;
  background: rgba(13, 19, 27, 0.80);
  border: 1px solid rgba(148, 163, 184, 0.28);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.42);
  color: rgba(241, 245, 249, 0.88);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease, transform 0.14s ease, box-shadow 0.18s ease;
}

.track-dock-standalone-btn .material-icons {
  font-size: 21px;
}

.track-dock-standalone-btn:hover {
  background: rgba(255, 255, 255, 0.14);
  border-color: rgba(148, 163, 184, 0.45);
  color: #ffffff;
}

.track-dock-standalone-btn.is-active {
  color: #00e5ff;
  background: rgba(0, 229, 255, 0.18);
  border-color: rgba(0, 229, 255, 0.78);
  box-shadow: 0 0 12px rgba(0, 229, 255, 0.32), 0 8px 22px rgba(0, 0, 0, 0.42);
  transform: scale(1.04);
}

.track-dock-standalone-btn.is-person-switch {
  flex-direction: column;
  gap: 1px;
  height: auto;
  padding: 6px 4px;
  color: #fde047;
  border-color: rgba(250, 204, 21, 0.55);
  background: rgba(13, 19, 27, 0.72);
}

.track-dock-standalone-btn.is-person-switch:hover {
  background: rgba(250, 204, 21, 0.18);
  border-color: rgba(250, 204, 21, 0.85);
  color: #fef08a;
}

.person-switch-count {
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.02em;
}

.track-dock-pane-tag {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1;
  padding: 3px 7px;
  border-radius: 999px;
  color: rgba(226, 232, 240, 0.78);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(148, 163, 184, 0.28);
  user-select: none;
}

.track-dock-pane-tag.is-tracking-on {
  color: #38bdf8;
  border-color: rgba(56, 189, 248, 0.65);
  background: rgba(56, 189, 248, 0.14);
}

.track-dock-btn {
  width: 38px;
  height: 38px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: rgba(241, 245, 249, 0.88);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease, transform 0.14s ease;
}

.track-dock-btn .material-icons {
  font-size: 25px;
}

.track-dock-btn .bust-icon-svg {
  width: 26px;
  height: 26px;
}

.track-dock-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  border-color: rgba(148, 163, 184, 0.35);
  color: #ffffff;
}

.track-dock-btn.is-active {
  color: #00e5ff;
  background: rgba(0, 229, 255, 0.16);
  border-color: rgba(0, 229, 255, 0.75);
  box-shadow: 0 0 10px rgba(0, 229, 255, 0.28);
  transform: scale(1.04);
}

.face-track-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: rgba(15, 23, 30, 0.88);
  border: 1px solid rgba(148, 163, 184, 0.45);
  border-radius: 999px;
  padding: 4px 10px;
  color: #e2e8f0;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.pane-select-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: rgba(15, 23, 30, 0.55);
  border: 1px solid rgba(148, 163, 184, 0.35);
  border-radius: 5px;
  padding: 1px 2px;
}

.pane-select-btn .mode-badge {
  font-size: 10px;
  padding: 1px 5px;
}

.pane-select-btn.is-tracking-on .mode-badge {
  box-shadow: inset 0 -2px 0 #22c55e;
}

.face-track-badge.is-locked {
  border-color: rgba(34, 197, 94, 0.7);
}

.face-track-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #f59e0b;
}

.face-track-badge.is-locked .face-track-dot {
  background: #22c55e;
  box-shadow: 0 0 6px rgba(34, 197, 94, 0.8);
}

.face-track-badge-ratio {
  color: #7dd3fc;
  font-variant-numeric: tabular-nums;
}
/* Step 1: 人物検出オーバーレイ & 左眼元映像ミニマップ */
.fun-det-overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 6;
}

.fun-det-hud {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 12;
  display: flex;
  flex-direction: column;
  gap: 6px;
  pointer-events: none;
}

.fun-det-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid rgba(34, 197, 94, 0.55);
  color: #e2e8f0;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  pointer-events: auto;
}

.fun-det-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #22c55e;
}

.fun-det-crowd-badge {
  padding: 0 6px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.22);
  border: 1px solid rgba(245, 158, 11, 0.65);
  color: #fbbf24;
  font-size: 10px;
}

.fun-det-mini-toggle {
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.45);
  background: rgba(30, 41, 59, 0.9);
  color: #cbd5e1;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}

.fun-det-mini-toggle.is-active {
  border-color: #38bdf8;
  color: #7dd3fc;
}

.fun-det-minimap-wrap {
  width: fit-content;
  padding: 6px 6px 0;
  border-radius: 10px;
  background: rgba(22, 24, 28, 0.90);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(8px);
  overflow: hidden;
  pointer-events: auto;
}

.fun-det-bottom-left {
  position: absolute;
  left: 10px;
  bottom: 108px;
  z-index: 12;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  pointer-events: none;
  transition: bottom 0.35s ease;
}

.fun-det-bottom-left.is-controls-hidden {
  bottom: 10px;
}

.fun-det-minimap-status {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 7px 3px;
  color: #e2e8f0;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.fun-det-minimap-status .fun-det-dot {
  width: 7px;
  height: 7px;
  background: #22d3ee;
  box-shadow: 0 0 6px rgba(34, 211, 238, 0.7);
  flex-shrink: 0;
}
.fun-det-minimap-status .fun-det-dot.is-off {
  background: #64748b;
  box-shadow: none;
}

.fun-det-status-sep {
  color: rgba(148, 163, 184, 0.45);
  font-weight: 400;
}

.fun-det-status-msg {
  color: #cbd5e1;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fun-track-tuning-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding-bottom: 4px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.2);
}

.fun-det-minimap-canvas {
  display: block;
  width: 210px;
  height: 210px;
  border-radius: 6px;
  background: #000;
}

/* Step 3: 状態ピル & 右上人物ロックバー & クリック候補ピッカー */
.fun-state-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.fun-state-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.45);
  color: #e2e8f0;
  font-size: 11px;
  font-weight: 700;
  pointer-events: auto;
  cursor: pointer;
}

.fun-state-pill.is-selected { border-color: #38bdf8; }
.fun-state-dot { width: 7px; height: 7px; border-radius: 999px; background: #64748b; }
.fun-state-pill.is-tracking .fun-state-dot { background: #22c55e; }
.fun-state-pill.is-reconfirming .fun-state-dot { background: #f59e0b; }
.fun-state-pill.is-lost .fun-state-dot { background: #ef4444; }
.fun-state-pill.is-manual_view .fun-state-dot { background: #38bdf8; }
.fun-state-pane { padding: 0 4px; border-radius: 4px; background: rgba(56, 189, 248, 0.25); color: #7dd3fc; font-size: 10px; }
.fun-state-target { color: #93c5fd; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fun-state-warn { color: #fbbf24; font-size: 10px; }
.fun-resume-btn {
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid #38bdf8;
  background: rgba(56, 189, 248, 0.22);
  color: #e0f2fe;
  font-size: 10px;
  cursor: pointer;
}

.fun-top-right-hud {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 125;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: none;
  max-height: calc(100% - 20px);
}

.fun-person-lock-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 12px;
  border-radius: 10px;
  background: rgba(30, 33, 38, 0.80);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.38);
  backdrop-filter: blur(10px);
  pointer-events: auto;
}

.fun-ribbon-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 2px 2px 0;
  border: none;
  background: transparent;
  color: #f1f5f9;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  cursor: default;
}
.fun-ribbon-status.is-clickable {
  cursor: pointer;
}
.fun-ribbon-status.is-clickable:hover .fun-ribbon-status-text {
  color: #7dd3fc;
  text-decoration: underline;
}
.fun-ribbon-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #64748b;
  flex-shrink: 0;
}
.fun-ribbon-status.is-tracking .fun-ribbon-dot {
  background: #22d3ee;
  box-shadow: 0 0 6px rgba(34, 211, 238, 0.75);
}
.fun-ribbon-status.is-reconfirming .fun-ribbon-dot {
  background: #f59e0b;
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.7);
}
.fun-ribbon-status.is-lost .fun-ribbon-dot {
  background: #ef4444;
  box-shadow: 0 0 6px rgba(239, 68, 68, 0.7);
}
.fun-ribbon-status.is-manual_view .fun-ribbon-dot {
  background: #38bdf8;
}
.fun-ribbon-warn {
  color: #fbbf24;
  font-size: 11px;
}

.fun-ribbon-group {
  display: flex;
  align-items: center;
  gap: 6px;
}
.fun-ribbon-thumbs {
  display: flex;
  align-items: center;
  gap: 5px;
}
.fun-ribbon-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: 2px;
}

.fun-lock-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: rgba(226, 232, 240, 0.8);
  cursor: pointer;
  transition: color 0.14s ease, background-color 0.14s ease;
}
.fun-lock-icon-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
}
.fun-lock-icon-btn.is-active {
  background: rgba(34, 211, 238, 0.18);
  color: #22d3ee;
}
.fun-lock-icon-btn .material-icons {
  font-size: 18px;
  line-height: 1;
}
.fun-lock-icon-btn.is-clear .material-icons {
  font-size: 19px;
}

.fun-lock-label {
  font-size: 11px;
  font-weight: 600;
  color: rgba(226, 232, 240, 0.85);
  white-space: nowrap;
}
.fun-lock-btn {
  position: relative;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 6px;
  border: 1.5px solid rgba(255, 255, 255, 0.18);
  overflow: hidden;
  background: #0f172a;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}
.fun-lock-btn:hover {
  transform: scale(1.08);
  border-color: rgba(34, 211, 238, 0.85);
}
.fun-lock-btn.is-detected {
  border: 1.5px solid rgba(74, 222, 128, 0.8);
}
.fun-lock-btn.is-reconfirming {
  border: 2px solid #f59e0b;
  box-shadow: 0 0 7px rgba(245, 158, 11, 0.55);
}
.fun-lock-btn.is-active,
.fun-lock-btn.is-cast.is-active,
.fun-lock-btn.is-cast-match {
  border: 2px solid #22d3ee;
  box-shadow: 0 0 8px rgba(34, 211, 238, 0.65);
}
.fun-lock-btn.is-loading {
  opacity: 0.55;
  cursor: wait;
}
.fun-lock-btn.is-stale {
  border: 1.5px dashed rgba(239, 68, 68, 0.85);
  opacity: 0.6;
  filter: grayscale(0.35);
}
.fun-lock-btn img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center top;
}
.fun-lock-sim-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 6px 0 1px;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.82));
  color: #f8fafc;
  font-size: 9px;
  font-weight: 700;
  line-height: 1.1;
  text-align: center;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
}
.fun-lock-sim-overlay.is-match {
  color: #67e8f9;
}

.fun-person-preview {
  position: fixed;
  z-index: 1600;
  width: 160px;
  padding: 6px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.96);
  border: 1px solid rgba(129, 140, 248, 0.6);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.65);
  pointer-events: none;
}
.fun-person-preview img { display: block; width: 100%; height: 140px; object-fit: cover; object-position: center top; border-radius: 7px; }
.fun-preview-head {
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.fun-preview-badge {
  padding: 2px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.2;
}
.fun-preview-badge.is-tracking { background: rgba(34, 211, 238, 0.2); color: #22d3ee; border: 1px solid rgba(34, 211, 238, 0.5); }
.fun-preview-badge.is-reconfirming { background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.5); }
.fun-preview-badge.is-detected { background: rgba(74, 222, 128, 0.16); color: #4ade80; border: 1px solid rgba(74, 222, 128, 0.45); }
.fun-preview-badge.is-stale { background: rgba(239, 68, 68, 0.18); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.5); }
.fun-preview-id {
  font-size: 10px;
  font-weight: 700;
  color: #cbd5e1;
  font-variant-numeric: tabular-nums;
}
.fun-preview-stats {
  margin-top: 5px;
  padding-top: 5px;
  border-top: 1px solid rgba(148, 163, 184, 0.2);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.fun-preview-stat-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: #94a3b8;
  line-height: 1.2;
}
.fun-preview-stat-val {
  color: #f8fafc;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.fun-person-preview-label {
  margin-top: 4px;
  font-size: 11px;
  font-weight: 700;
  color: #f8fafc;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fun-click-picker {
  position: absolute;
  z-index: 20;
  min-width: 160px;
  padding: 8px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.95);
  border: 1px solid rgba(56, 189, 248, 0.65);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.fun-click-picker-title { font-size: 11px; font-weight: 700; color: #93c5fd; }
.fun-click-picker-btn,
.fun-click-picker-cancel {
  padding: 4px 8px;
  border-radius: 5px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(30, 41, 59, 0.9);
  color: #f8fafc;
  font-size: 11px;
  cursor: pointer;
  text-align: left;
}
.fun-click-picker-btn:hover { border-color: #38bdf8; background: rgba(56, 189, 248, 0.22); }

.fun-track-tuning-panel {
  width: 320px;
  max-height: calc(100% - 62px);
  overflow-y: auto;
  margin-right: 66px;
  padding: 14px 16px;
  border-radius: 12px;
  background: rgba(15, 23, 42, 0.94);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(56, 189, 248, 0.45);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.6);
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: #e2e8f0;
  font-size: 12px;
  pointer-events: auto;
  user-select: none;
}
.fun-track-tuning-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.fun-track-tuning-title {
  font-size: 13px;
  font-weight: 700;
  color: #93c5fd;
  letter-spacing: 0.02em;
}
.fun-track-tuning-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.fun-track-tuning-reset {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.4);
  background: rgba(30, 41, 59, 0.9);
  color: #cbd5e1;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
}
.fun-track-tuning-reset:hover {
  border-color: #38bdf8;
  background: rgba(56, 189, 248, 0.18);
  color: #fff;
}
.fun-track-tuning-close {
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(30, 41, 59, 0.85);
  color: #cbd5e1;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.fun-track-tuning-close:hover {
  border-color: #38bdf8;
  color: #fff;
}
.fun-track-tuning-actions {
  display: flex;
  gap: 6px;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.22);
}
.fun-track-action-btn {
  flex: 1;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.4);
  background: rgba(30, 41, 59, 0.9);
  color: #cbd5e1;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease, color 0.14s ease;
}
.fun-track-action-btn:hover {
  border-color: #38bdf8;
  color: #f8fafc;
}
.fun-track-action-btn.is-active {
  border-color: #38bdf8;
  background: rgba(56, 189, 248, 0.22);
  color: #7dd3fc;
}
.fun-track-tuning-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.fun-track-tuning-row {
  display: grid;
  grid-template-columns: 112px 1fr 48px;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
.fun-track-tuning-label {
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: #cbd5e1;
}
.fun-track-tuning-val {
  padding: 1px 7px;
  border-radius: 4px;
  background: rgba(30, 41, 59, 0.95);
  border: 1px solid rgba(148, 163, 184, 0.25);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  font-weight: 700;
  color: #f8fafc;
  min-width: 52px;
  text-align: center;
}
.fun-track-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 6px;
  margin: 4px 0;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.3);
  outline: none;
  cursor: pointer;
}
.fun-track-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #38bdf8;
  border: 2px solid #e0f2fe;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
  cursor: grab;
  transition: transform 0.12s ease, background-color 0.12s ease;
}
.fun-track-slider::-webkit-slider-thumb:hover {
  transform: scale(1.15);
  background: #7dd3fc;
}
.fun-track-slider::-webkit-slider-thumb:active {
  cursor: grabbing;
  transform: scale(1.1);
}
.fun-track-slider::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #38bdf8;
  border: 2px solid #e0f2fe;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
  cursor: grab;
  transition: transform 0.12s ease, background-color 0.12s ease;
}
.fun-track-slider::-moz-range-thumb:hover {
  transform: scale(1.15);
  background: #7dd3fc;
}
.fun-track-tuning-sep {
  height: 1px;
  background: rgba(148, 163, 184, 0.25);
  margin: 0;
}
.fun-track-tuning-subheader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 700;
  color: #38bdf8;
  font-size: 12px;
}
.fun-track-current-badge {
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.45);
  color: #7dd3fc;
  font-size: 10px;
  font-weight: 700;
}
.fun-track-mode-ratios {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.fun-track-mode-row {
  display: grid;
  grid-template-columns: 76px 1fr 48px;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
.fun-track-mode-label {
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: #cbd5e1;
}
.fun-track-slider.is-compact {
  margin: 2px 0;
}
.fun-track-tuning-val.is-compact {
  min-width: 48px;
  padding: 1px 5px;
}
.fun-track-mode-row.is-current-mode .fun-track-mode-label {
  color: #38bdf8;
  font-weight: 700;
}
.fun-track-mode-row.is-current-mode .fun-track-tuning-val {
  border-color: rgba(56, 189, 248, 0.55);
  color: #7dd3fc;
}
.fun-state-mode {
  color: #38bdf8;
  font-weight: 700;
}
.fun-state-pill-right {
  align-self: flex-end;
  pointer-events: auto;
  cursor: pointer;
}
</style>
