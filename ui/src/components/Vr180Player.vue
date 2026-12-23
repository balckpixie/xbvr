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
      <canvas v-show="viewMode === 'vr' && isPoseDebug" ref="debugOverlayCanvas" class="vr-debug-overlay"></canvas>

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

      <!-- 顔・バスト・全身追従ステータスバッジ（ダブルアングル時は左右独立表示） -->
      <div v-if="viewMode === 'vr' && isAnyPaneTracking" class="face-track-badges">
        <button
          v-for="paneKey in activeTrackPanes"
          :key="paneKey"
          type="button"
          class="face-track-badge"
          :class="{ 'is-locked': paneTrack[paneKey].detected }"
          title="クリックしてこの画面の追従・拡大縮小率チューニングを開く"
          @mousedown.stop
          @mouseup.stop
          @pointerdown.stop
          @pointerup.stop
          @click.stop="onBadgeClick(paneKey)"
        >
          <span class="face-track-dot"></span>
          <span>{{ getBadgeLabelForPane(paneKey) }}{{ doubleAngle ? (paneKey === 'right' ? ' (右)' : ' (左)') : '' }}</span>
          <span v-if="faceTrackAutoZoom" class="face-track-badge-ratio">{{ Math.round(paneTrack[paneKey].targetRatio * 100) }}%</span>
        </button>
      </div>

      <!-- 複数人追従ターゲット選択バー（右上: 方法A 検出顔 / 方法B 出演女優顔写真） -->
      <div
        v-if="viewMode === 'vr' && isAnyPaneTracking && (liveFaceThumbs.length >= 2 || castActors.length > 1)"
        class="person-lock-bar"
        @mousedown.stop
        @mouseup.stop
        @pointerdown.stop
        @pointerup.stop
        @wheel.stop
      >
        <template v-if="liveFaceThumbs.length >= 2">
          <span class="person-lock-label">検出</span>
          <div
            v-for="(opt, idx) in liveFaceThumbs"
            :key="`live-face-${idx}`"
            class="person-lock-item"
          >
            <button
              type="button"
              class="person-lock-btn"
              :class="{
                'is-active': opt.isLocked && !opt.isCastMatched,
                'is-cast-match': opt.isCastMatched
              }"
              @mouseenter="showPersonLockPreview($event, opt.dataUrl, formatLiveFacePreviewLabel(opt))"
              @mouseleave="personLockPreview = null"
              @click.stop="selectLiveFaceTarget(opt)"
            >
              <img :src="opt.dataUrl" :alt="`Person ${idx + 1}`" />
            </button>
            <span
              v-if="lockedCastActorId !== null"
              class="person-lock-sim"
              :class="{ 'is-match': opt.isCastMatched }"
            >
              {{ opt.similarity != null ? `${Math.round(opt.similarity * 100)}%` : '--%' }}
            </span>
          </div>
        </template>

        <template v-if="castActors.length > 1">
          <span v-if="liveFaceThumbs.length >= 2" class="person-lock-sep"></span>
          <span class="person-lock-label">出演</span>
          <button
            v-for="ca in castActors"
            :key="`cast-lock-${ca.id}`"
            type="button"
            class="person-lock-btn is-cast"
            :class="{ 'is-active': lockedCastActorId === ca.id, 'is-loading': castLockLoading && lockedCastActorId === ca.id }"
            :title="`${ca.name} の顔写真で追従対象を指定`"
            @mouseenter="showPersonLockPreview($event, formatCastImageURL(ca.face_image_url || ca.image_url), ca.name)"
            @mouseleave="personLockPreview = null"
            @click.stop="lockTargetByCastActor(ca)"
          >
            <img
              :src="formatCastImageURL(ca.face_image_url || ca.image_url)"
              :alt="ca.name"
              @error="$event.target.src = '/ui/images/blank_female_profile.png'"
            />
          </button>
        </template>

        <button
          v-if="lockedCastActorId !== null || selectedLiveFaceSide !== null"
          type="button"
          class="person-lock-clear"
          title="顔ロックを解除"
          @click.stop="clearPersonFaceLock()"
        >
          ×
        </button>
      </div>

      <!-- 人物ロックバー ホバー拡大プレビュー -->
      <div
        v-if="personLockPreview"
        class="person-lock-preview"
        :style="{ left: `${personLockPreview.left}px`, top: `${personLockPreview.top}px` }"
      >
        <img
          :src="personLockPreview.src"
          :alt="personLockPreview.label"
          @error="$event.target.src = '/ui/images/blank_female_profile.png'"
        />
        <div class="person-lock-preview-label">{{ personLockPreview.label }}</div>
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

        <!-- 自動追従 & ズーム チューニング -->
        <div class="face-tuning-section">
          <div v-if="doubleAngle" class="tuning-seg-row">
            <div class="zoom-tuning-label mb-1">
              <span class="tuning-sub-caption">設定対象画面</span>
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': doubleAngleSeparatePersons }"
                @click.stop="doubleAngleSeparatePersons = !doubleAngleSeparatePersons"
                title="複数人検出時に左画面と右画面で別々の人物を自動追従する"
              >
                左右別人物 {{ doubleAngleSeparatePersons ? 'ON' : 'OFF' }}
              </button>
            </div>
            <div class="tuning-seg-group tuning-seg-2">
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': faceTrackPane === 'left' }"
                @click.stop="setFaceTrackPane('left')"
              >
                左画面{{ paneTrack.left.enabled ? ' ●' : '' }}
              </button>
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': faceTrackPane === 'right' }"
                @click.stop="setFaceTrackPane('right')"
              >
                右画面{{ paneTrack.right.enabled ? ' ●' : '' }}
              </button>
            </div>
          </div>

          <div class="zoom-tuning-label tuning-switch-row">
            <span>追従制御{{ doubleAngle ? (faceTrackPane === 'right' ? ' (右)' : ' (左)') : '' }}</span>
            <div class="face-tuning-toggles">
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': isFaceTracking }"
                @click.stop="toggleFaceTracking()"
              >
                自動追従 {{ isFaceTracking ? 'ON' : 'OFF' }}
              </button>
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': faceTrackAutoZoom }"
                @click.stop="faceTrackAutoZoom = !faceTrackAutoZoom"
              >
                自動ズーム {{ faceTrackAutoZoom ? 'ON' : 'OFF' }}
              </button>
            </div>
          </div>

          <div class="zoom-tuning-label tuning-switch-row">
            <span>AI画像認識 (ONNX)</span>
            <div class="face-tuning-toggles">
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': aiUseOnnx }"
                @click.stop="toggleAiUseOnnx"
                title="ONNX(AI画像認識)の使用を切り替える"
              >
                AI画像認識 {{ aiUseOnnx ? 'ON' : 'OFF' }}
              </button>
            </div>
          </div>

          <div class="zoom-tuning-label tuning-switch-row">
            <span>認識枠表示</span>
            <div class="face-tuning-toggles">
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': isPoseDebug }"
                @click.stop="togglePoseDebug"
                title="AI認識枠や骨格ラインを映像上に表示"
              >
                認識枠表示 {{ isPoseDebug ? 'ON' : 'OFF' }}
              </button>
            </div>
          </div>

          <div
            v-if="isFaceTracking && paneTrack[selectedTrackPane].detectedPersonCount >= 2"
            class="zoom-tuning-label tuning-switch-row"
          >
            <span>人物切替</span>
            <div class="face-tuning-toggles">
              <button
                type="button"
                class="face-mini-btn is-active"
                @click.stop="switchTrackedPerson(selectedTrackPane)"
                title="検出された次の人物へ追従対象を切り替え"
              >
                人物切替 ({{ paneTrack[selectedTrackPane].selectedPersonIdx + 1 }}/{{ paneTrack[selectedTrackPane].detectedPersonCount }})
              </button>
            </div>
          </div>

          <div class="tuning-seg-row">
            <span class="tuning-sub-caption">追従ターゲット</span>
            <div class="tuning-seg-group tuning-seg-8">
              <button
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'face' }"
                @click.stop="setFaceTrackTargetType('face')"
              >
                <span class="material-icons tuning-target-icon">face</span>
                <span>顔</span>
              </button>
              <button
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'mouth' }"
                @click.stop="setFaceTrackTargetType('mouth')"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M3.5 12.0 Q7.5 6.8 12.0 8.8 Q16.5 6.8 20.5 12.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                  <path d="M3.5 12.0 Q12.0 18.8 20.5 12.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                  <path d="M5.2 12.0 Q9.0 11.2 12.0 12.2 Q15.0 11.2 18.8 12.0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
                </svg>
                <span>口</span>
              </button>
              <button
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'bust' }"
                @click.stop="setFaceTrackTargetType('bust')"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M6.2 6.4 A5.2 5.4 0 1 0 11.3 14.0" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="butt" />
                  <path d="M17.8 6.4 A5.2 5.4 0 1 1 12.7 14.0" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="butt" />
                  <circle cx="6.5" cy="13.2" r="1.5" fill="currentColor" opacity="0.82" />
                  <circle cx="17.5" cy="13.2" r="1.5" fill="currentColor" opacity="0.82" />
                </svg>
                <span>バスト</span>
              </button>
              <button
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'vzone' }"
                @click.stop="setFaceTrackTargetType('vzone')"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M4.5 4.0 Q3.2 12.0 5.5 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
                  <path d="M19.5 4.0 Q20.8 12.0 18.5 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
                  <path d="M6.0 8.5 L12.0 16.5 L18.0 8.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                  <path d="M12.0 16.5 L12.0 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
                </svg>
                <span>Vゾーン</span>
              </button>
              <button
                v-if="!aiUseOnnx"
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'torso' }"
                @click.stop="setFaceTrackTargetType('torso')"
                title="胸からVゾーンまで (トルソー)"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                  <path d="M10.2 2.4 L13.8 2.4 L13.9 3.6 C14.0 4.3 15.2 4.9 17.2 5.4 C19.0 5.9 19.6 7.5 18.8 9.6 C18.1 11.3 17.2 12.4 16.8 13.8 C16.5 15.0 17.2 16.6 18.1 18.2 C18.7 19.3 19.0 20.5 19.1 21.5 L4.9 21.5 C5.0 20.5 5.3 19.3 5.9 18.2 C6.8 16.6 7.5 15.0 7.2 13.8 C6.8 12.4 5.9 11.3 5.2 9.6 C4.4 7.5 5.0 5.9 6.8 5.4 C8.8 4.9 10.0 4.3 10.1 3.6 Z" fill="currentColor" />
                </svg>
                <span>トルソー</span>
              </button>
              <button
                v-if="aiUseOnnx"
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'torso' }"
                @click.stop="setFaceTrackTargetType('torso')"
                title="骨格+ONNX(胸/Vゾーン)で胸からVゾーンまで確実に収める"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                  <defs>
                    <mask id="torso-ai-cutout-tuning">
                      <rect x="0" y="0" width="24" height="24" fill="white" />
                      <text x="13.8" y="21.2" fill="black" stroke="black" stroke-width="2.4" stroke-linejoin="round" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                    </mask>
                  </defs>
                  <path mask="url(#torso-ai-cutout-tuning)" d="M10.2 2.4 L13.8 2.4 L13.9 3.6 C14.0 4.3 15.2 4.9 17.2 5.4 C19.0 5.9 19.6 7.5 18.8 9.6 C18.1 11.3 17.2 12.4 16.8 13.8 C16.5 15.0 17.2 16.6 18.1 18.2 C18.7 19.3 19.0 20.5 19.1 21.5 L4.9 21.5 C5.0 20.5 5.3 19.3 5.9 18.2 C6.8 16.6 7.5 15.0 7.2 13.8 C6.8 12.4 5.9 11.3 5.2 9.6 C4.4 7.5 5.0 5.9 6.8 5.4 C8.8 4.9 10.0 4.3 10.1 3.6 Z" fill="currentColor" />
                  <text x="13.8" y="21.2" fill="currentColor" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                </svg>
                <span>トルソーAI</span>
              </button>
              <button
                v-if="!aiUseOnnx"
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'busttop' }"
                @click.stop="setFaceTrackTargetType('busttop')"
                title="顔から胸まで (バストアップ)"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                  <defs>
                    <mask id="busttop-cutout-tuning">
                      <rect x="0" y="0" width="24" height="24" fill="white" />
                      <path d="M7.1 17.0 C6.7 18.6 6.6 20.1 6.5 21.8" fill="none" stroke="black" stroke-width="1.4" stroke-linecap="round" />
                      <path d="M8.0 16.0 A2.4 2.5 0 0 0 12.1 18.0" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                      <path d="M16.9 17.0 C17.3 18.6 17.4 20.1 17.5 21.8" fill="none" stroke="black" stroke-width="1.4" stroke-linecap="round" />
                    </mask>
                  </defs>
                  <path mask="url(#busttop-cutout-tuning)" d="M12 2.4 C9.1 2.4 7.7 4.4 7.5 6.8 C7.3 8.4 6.6 9.8 6.4 10.7 C7.3 11.4 8.5 11.5 9.6 11.1 L9.6 12.6 C6.5 13.1 5.0 14.5 4.4 17.5 L3.8 21.5 L20.2 21.5 L19.6 17.5 C19.0 14.5 17.5 13.1 14.4 12.6 L14.4 11.1 C15.5 11.5 16.7 11.4 17.6 10.7 C17.4 9.8 16.7 8.4 16.5 6.8 C16.3 4.4 14.9 2.4 12 2.4 Z" fill="currentColor" />
                </svg>
                <span>バストアップ</span>
              </button>
              <button
                v-if="aiUseOnnx"
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'bustup2' }"
                @click.stop="setFaceTrackTargetType('bustup2')"
                title="骨格(顔)+ONNX(胸)で頭から胸まで確実に収める"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                  <defs>
                    <mask id="bustup2-cutout-tuning">
                      <rect x="0" y="0" width="24" height="24" fill="white" />
                      <path d="M7.1 17.0 C6.7 18.6 6.6 20.1 6.5 21.8" fill="none" stroke="black" stroke-width="1.4" stroke-linecap="round" />
                      <path d="M8.0 16.0 A2.4 2.5 0 0 0 12.1 18.0" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                      <text x="13.8" y="21.2" fill="black" stroke="black" stroke-width="2.4" stroke-linejoin="round" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                    </mask>
                  </defs>
                  <path mask="url(#bustup2-cutout-tuning)" d="M12 2.4 C9.1 2.4 7.7 4.4 7.5 6.8 C7.3 8.4 6.6 9.8 6.4 10.7 C7.3 11.4 8.5 11.5 9.6 11.1 L9.6 12.6 C6.5 13.1 5.0 14.5 4.4 17.5 L3.8 21.5 L20.2 21.5 L19.6 17.5 C19.0 14.5 17.5 13.1 14.4 12.6 L14.4 11.1 C15.5 11.5 16.7 11.4 17.6 10.7 C17.4 9.8 16.7 8.4 16.5 6.8 C16.3 4.4 14.9 2.4 12 2.4 Z" fill="currentColor" />
                  <text x="13.8" y="21.2" fill="currentColor" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                </svg>
                <span>バストアップAI</span>
              </button>
              <button
                v-if="!aiUseOnnx"
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'upper' }"
                @click.stop="setFaceTrackTargetType('upper')"
                title="頭からVゾーンまで (上半身)"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                  <defs>
                    <mask id="upper-cutout-tuning">
                      <rect x="0" y="0" width="24" height="24" fill="white" />
                      <path d="M8.4 17.8 L12.0 21.0 L15.6 17.8" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
                      <path d="M12.0 21.0 L12.0 22.4" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                    </mask>
                  </defs>
                  <path mask="url(#upper-cutout-tuning)" d="M12 1.6 C9.8 1.6 8.8 3.2 8.6 5.0 C8.4 6.2 7.8 7.2 7.6 7.8 C8.4 8.3 9.4 8.4 10.2 8.0 L10.2 9.2 C7.6 9.6 6.2 10.6 5.8 12.6 C5.6 13.6 6.1 14.4 6.8 15.0 C7.5 16.0 7.6 17.2 6.8 18.8 C6.1 20.1 5.9 21.2 5.9 22.0 L18.1 22.0 C18.1 21.2 17.9 20.1 17.2 18.8 C16.4 17.2 16.5 16.0 17.2 15.0 C17.9 14.4 18.4 13.6 18.2 12.6 C17.8 10.6 16.4 9.6 13.8 9.2 L13.8 8.0 C14.6 8.4 15.6 8.3 16.4 7.8 C16.2 7.2 15.6 6.2 15.4 5.0 C15.2 3.2 14.2 1.6 12 1.6 Z" fill="currentColor" />
                </svg>
                <span>上半身</span>
              </button>
              <button
                v-if="aiUseOnnx"
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'upper2' }"
                @click.stop="setFaceTrackTargetType('upper2')"
                title="骨格(顔)+ONNX(Vゾーン)で頭から股まで確実に収める"
              >
                <svg class="tuning-target-svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                  <defs>
                    <mask id="upper2-cutout-tuning">
                      <rect x="0" y="0" width="24" height="24" fill="white" />
                      <path d="M8.4 17.8 L12.0 21.0 L15.6 17.8" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
                      <path d="M12.0 21.0 L12.0 22.4" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                      <text x="13.8" y="21.2" fill="black" stroke="black" stroke-width="2.4" stroke-linejoin="round" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                    </mask>
                  </defs>
                  <path mask="url(#upper2-cutout-tuning)" d="M12 1.6 C9.8 1.6 8.8 3.2 8.6 5.0 C8.4 6.2 7.8 7.2 7.6 7.8 C8.4 8.3 9.4 8.4 10.2 8.0 L10.2 9.2 C7.6 9.6 6.2 10.6 5.8 12.6 C5.6 13.6 6.1 14.4 6.8 15.0 C7.5 16.0 7.6 17.2 6.8 18.8 C6.1 20.1 5.9 21.2 5.9 22.0 L18.1 22.0 C18.1 21.2 17.9 20.1 17.2 18.8 C16.4 17.2 16.5 16.0 17.2 15.0 C17.9 14.4 18.4 13.6 18.2 12.6 C17.8 10.6 16.4 9.6 13.8 9.2 L13.8 8.0 C14.6 8.4 15.6 8.3 16.4 7.8 C16.2 7.2 15.6 6.2 15.4 5.0 C15.2 3.2 14.2 1.6 12 1.6 Z" fill="currentColor" />
                  <text x="13.8" y="21.2" fill="currentColor" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                </svg>
                <span>上半身AI</span>
              </button>
              <button
                type="button"
                class="face-mini-btn tuning-target-btn"
                :class="{ 'is-active': faceTrackTargetType === 'body' }"
                @click.stop="setFaceTrackTargetType('body')"
              >
                <span class="material-icons tuning-target-icon">accessibility_new</span>
                <span>全身</span>
              </button>
            </div>
          </div>

          <div v-if="faceTrackTargetType === 'bust' || faceTrackTargetType === 'vzone' || faceTrackTargetType === 'busttop'" class="tuning-subcard">
            <div v-if="faceTrackTargetType === 'bust' || faceTrackTargetType === 'vzone'" class="zoom-tuning-label">
              <span>{{ faceTrackTargetType === 'vzone' ? 'Vゾーン検出方式' : 'バスト検出方式' }}</span>
              <div class="face-tuning-toggles">
                <button
                  type="button"
                  class="face-mini-btn"
                  :class="{ 'is-active': currentEngineUsePose }"
                  @click.stop="toggleBustEngine('pose')"
                >
                  姿勢推定 {{ currentEngineUsePose ? 'ON' : 'OFF' }}
                </button>
              </div>
            </div>

            <div
              v-if="faceTrackTargetType === 'bust' || faceTrackTargetType === 'busttop'"
              class="zoom-tuning-row mb-0"
              :class="{ 'mt-2': faceTrackTargetType === 'bust' }"
            >
              <div class="zoom-tuning-label">
                <span>胸位置オフセット (上下)</span>
                <div class="face-tuning-toggles">
                  <button
                    type="button"
                    class="face-mini-btn"
                    :class="{ 'is-active': bustAutoOffset }"
                    @click.stop="bustAutoOffset = !bustAutoOffset"
                    title="カメラの上向き/下向きに応じて胸位置オフセットを自動補正"
                  >
                    自動補正 {{ bustAutoOffset ? 'ON' : 'OFF' }}
                  </button>
                  <span class="zoom-tuning-val">{{ Math.round(bustVerticalOffset * 100) }}%</span>
                </div>
              </div>
              <input
                type="range"
                class="zoom-tuning-slider"
                min="0.15"
                max="0.55"
                step="0.01"
                v-model.number="bustVerticalOffset"
              />
              <div class="face-ratio-hints">
                <span>上め (15%)</span>
                <span>標準 (45%)</span>
                <span>下め (55%)</span>
              </div>
            </div>
          </div>

          <div class="zoom-tuning-row mt-1">
            <div class="zoom-tuning-label">
              <span>{{ targetSizeLabel }}</span>
              <span class="zoom-tuning-val">{{ Math.round(faceTrackTargetRatio * 100) }}%</span>
            </div>
            <input
              type="range"
              class="zoom-tuning-slider"
              :min="targetRatioBounds.min"
              :max="targetRatioBounds.max"
              step="0.01"
              v-model.number="faceTrackTargetRatio"
            />
            <div class="face-ratio-hints">
              <span>広め ({{ Math.round(targetRatioBounds.min * 100) }}%)</span>
              <span>{{ targetRatioStandardLabel }}</span>
              <span>アップ ({{ Math.round(targetRatioBounds.max * 100) }}%)</span>
            </div>
          </div>

          <div class="zoom-tuning-row mt-1">
            <div class="zoom-tuning-label">
              <span>追従スピード (位置)</span>
              <span class="zoom-tuning-val">{{ Number(faceTrackSpeed).toFixed(1) }}</span>
            </div>
            <input
              type="range"
              class="zoom-tuning-slider"
              min="0.5"
              max="5.0"
              step="0.1"
              v-model.number="faceTrackSpeed"
            />
            <div class="face-ratio-hints">
              <span>ゆったり</span>
              <span>標準 (1.8)</span>
              <span>速め</span>
            </div>
          </div>

          <div class="zoom-tuning-row mt-1">
            <div class="zoom-tuning-label">
              <span>ズームスピード</span>
              <span class="zoom-tuning-val">{{ Number(faceTrackZoomSpeed).toFixed(1) }}</span>
            </div>
            <input
              type="range"
              class="zoom-tuning-slider"
              min="0.2"
              max="3.0"
              step="0.1"
              v-model.number="faceTrackZoomSpeed"
            />
            <div class="face-ratio-hints">
              <span>ゆっくり</span>
              <span>標準 (0.8)</span>
              <span>速め</span>
            </div>
          </div>

          <div class="zoom-tuning-row mt-1">
            <div class="zoom-tuning-label">
              <span>ズーム不感帯 (安定度)</span>
              <span class="zoom-tuning-val">±{{ Math.round(faceTrackZoomDeadzone * 100) }}%</span>
            </div>
            <input
              type="range"
              class="zoom-tuning-slider"
              min="0.03"
              max="0.25"
              step="0.01"
              v-model.number="faceTrackZoomDeadzone"
            />
            <div class="face-ratio-hints">
              <span>高感度 (3%)</span>
              <span>標準 (5%)</span>
              <span>安定 (25%)</span>
            </div>
          </div>

          <div class="zoom-tuning-row mt-1">
            <div class="zoom-tuning-label">
              <span>追従の遊び範囲 (位置不感帯)</span>
              <span class="zoom-tuning-val">±{{ Math.round(faceTrackDeadzone * 100) }}%</span>
            </div>
            <input
              type="range"
              class="zoom-tuning-slider"
              min="0.00"
              max="0.20"
              step="0.01"
              v-model.number="faceTrackDeadzone"
            />
            <div class="face-ratio-hints">
              <span>敏感 (0%)</span>
              <span>標準 (6%)</span>
              <span>大きめ (20%)</span>
            </div>
          </div>

          <div class="zoom-tuning-row mt-1">
            <div class="zoom-tuning-label">
              <span>追従間隔 (検出周期)</span>
              <span class="zoom-tuning-val">{{ faceTrackIntervalMs }} ms</span>
            </div>
            <input
              type="range"
              class="zoom-tuning-slider"
              min="100"
              max="1500"
              step="50"
              v-model.number="faceTrackIntervalMs"
            />
            <div class="face-ratio-hints">
              <span>高速 (100ms)</span>
              <span>標準 (250ms)</span>
              <span>省負荷 (1500ms)</span>
            </div>
          </div>

          <div class="zoom-tuning-label tuning-switch-row mt-1">
            <span>見失い時の挙動</span>
            <div class="face-tuning-toggles">
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': faceTrackHoldOnLost }"
                @click.stop="faceTrackHoldOnLost = !faceTrackHoldOnLost"
                title="ON時は追従対象が見つからない間、勝手に回転・ズームアウト探索せず現在位置を維持します"
              >
                迷い抑制 {{ faceTrackHoldOnLost ? 'ON' : 'OFF' }}
              </button>
            </div>
          </div>

          <div class="zoom-tuning-label tuning-switch-row mt-1">
            <span>背面補正</span>
            <div class="face-tuning-toggles">
              <button
                type="button"
                class="face-mini-btn"
                :class="{ 'is-active': faceTrackBackView }"
                @click.stop="faceTrackBackView = !faceTrackBackView"
                title="ON時は被写体が後ろ向き（後頭部・背中・お尻）の場合でも骨格・お尻検出を使って追従を維持します"
              >
                背面補正 {{ faceTrackBackView ? 'ON' : 'OFF' }}
              </button>
            </div>
          </div>

          <div class="zoom-tuning-row mt-1">
            <div class="zoom-tuning-label">
              <span>骨格認識の確信度閾値</span>
              <span class="zoom-tuning-val">{{ Math.round(faceTrackPoseConfidence * 100) }}%</span>
            </div>
            <input
              type="range"
              class="zoom-tuning-slider"
              min="0.20"
              max="0.90"
              step="0.05"
              v-model.number="faceTrackPoseConfidence"
            />
            <div class="face-ratio-hints">
              <span>検出優先 (20%)</span>
              <span>標準 (50%)</span>
              <span>誤検出抑制 (90%)</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 画面端 追従モードドック（シングル: 右端 / ダブルアングル: 左端=左画面・右端=右画面） -->
      <template v-if="viewMode === 'vr'">
        <div
          v-for="dock in trackingDocks"
          :key="dock.side"
          class="track-edge-stack"
          :class="[`is-${dock.side}`, { 'vr-controls-hide': !uiVisible }]"
          @mousedown.stop
          @mouseup.stop
          @pointerdown.stop
          @pointerup.stop
        >
          <div class="track-edge-dock" @wheel.prevent.stop="onTrackDockWheel($event, dock.pane)">
          <span v-if="dock.label" class="track-dock-pane-tag" :class="{ 'is-tracking-on': paneTrack[dock.pane].enabled }">
            {{ dock.label }}
          </span>

          <!-- 顔自動追従 -->
          <button
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'face' }"
            @click.stop="toggleTrackingMode('face', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'face' ? '顔自動追従 ON (クリックでOFF)' : '顔自動追従 OFF (クリックでON)'}`"
          >
            <span class="material-icons">face</span>
          </button>

          <!-- 口自動追従 -->
          <button
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'mouth' }"
            @click.stop="toggleTrackingMode('mouth', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'mouth' ? '口自動追従 ON (クリックでOFF)' : '口自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M3.5 12.0 Q7.5 6.8 12.0 8.8 Q16.5 6.8 20.5 12.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M3.5 12.0 Q12.0 18.8 20.5 12.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M5.2 12.0 Q9.0 11.2 12.0 12.2 Q15.0 11.2 18.8 12.0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
          </button>

          <!-- バスト自動追従 -->
          <button
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'bust' }"
            @click.stop="toggleTrackingMode('bust', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'bust' ? 'バスト自動追従 ON (クリックでOFF)' : 'バスト自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M6.2 6.4 A5.2 5.4 0 1 0 11.3 14.0" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="butt" />
              <path d="M17.8 6.4 A5.2 5.4 0 1 1 12.7 14.0" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="butt" />
              <circle cx="6.5" cy="13.2" r="1.5" fill="currentColor" opacity="0.82" />
              <circle cx="17.5" cy="13.2" r="1.5" fill="currentColor" opacity="0.82" />
            </svg>
          </button>

          <!-- Vゾーン(股)自動追従 -->
          <button
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'vzone' }"
            @click.stop="toggleTrackingMode('vzone', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'vzone' ? 'Vゾーン自動追従 ON (クリックでOFF)' : 'Vゾーン自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M4.5 4.0 Q3.2 12.0 5.5 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
              <path d="M19.5 4.0 Q20.8 12.0 18.5 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
              <path d="M6.0 8.5 L12.0 16.5 L18.0 8.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M12.0 16.5 L12.0 21.0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
            </svg>
          </button>

          <!-- トルソー(胸〜Vゾーン)自動追従 -->
          <button
            v-if="!aiUseOnnx"
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'torso' }"
            @click.stop="toggleTrackingMode('torso', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'torso' ? 'トルソー自動追従 ON (クリックでOFF)' : 'トルソー自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
              <path d="M10.2 2.4 L13.8 2.4 L13.9 3.6 C14.0 4.3 15.2 4.9 17.2 5.4 C19.0 5.9 19.6 7.5 18.8 9.6 C18.1 11.3 17.2 12.4 16.8 13.8 C16.5 15.0 17.2 16.6 18.1 18.2 C18.7 19.3 19.0 20.5 19.1 21.5 L4.9 21.5 C5.0 20.5 5.3 19.3 5.9 18.2 C6.8 16.6 7.5 15.0 7.2 13.8 C6.8 12.4 5.9 11.3 5.2 9.6 C4.4 7.5 5.0 5.9 6.8 5.4 C8.8 4.9 10.0 4.3 10.1 3.6 Z" fill="currentColor" />
            </svg>
          </button>

          <!-- トルソーAI(骨格+ONNX)自動追従 -->
          <button
            v-if="aiUseOnnx"
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'torso' }"
            @click.stop="toggleTrackingMode('torso', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'torso' ? 'トルソーAI自動追従 ON (クリックでOFF)' : 'トルソーAI自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
              <defs>
                <mask :id="`torso-ai-cutout-${dock.pane}`">
                  <rect x="0" y="0" width="24" height="24" fill="white" />
                  <text x="13.8" y="21.2" fill="black" stroke="black" stroke-width="2.4" stroke-linejoin="round" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                </mask>
              </defs>
              <path :mask="`url(#torso-ai-cutout-${dock.pane})`" d="M10.2 2.4 L13.8 2.4 L13.9 3.6 C14.0 4.3 15.2 4.9 17.2 5.4 C19.0 5.9 19.6 7.5 18.8 9.6 C18.1 11.3 17.2 12.4 16.8 13.8 C16.5 15.0 17.2 16.6 18.1 18.2 C18.7 19.3 19.0 20.5 19.1 21.5 L4.9 21.5 C5.0 20.5 5.3 19.3 5.9 18.2 C6.8 16.6 7.5 15.0 7.2 13.8 C6.8 12.4 5.9 11.3 5.2 9.6 C4.4 7.5 5.0 5.9 6.8 5.4 C8.8 4.9 10.0 4.3 10.1 3.6 Z" fill="currentColor" />
              <text x="13.8" y="21.2" fill="currentColor" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
            </svg>
          </button>

          <!-- バストアップ(顔から胸まで)自動追従 -->
          <button
            v-if="!aiUseOnnx"
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'busttop' }"
            @click.stop="toggleTrackingMode('busttop', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'busttop' ? 'バストアップ自動追従 ON (クリックでOFF)' : 'バストアップ自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
              <defs>
                <mask :id="`busttop-cutout-${dock.pane}`">
                  <rect x="0" y="0" width="24" height="24" fill="white" />
                  <path d="M7.1 17.0 C6.7 18.6 6.6 20.1 6.5 21.8" fill="none" stroke="black" stroke-width="1.4" stroke-linecap="round" />
                  <path d="M8.0 16.0 A2.4 2.5 0 0 0 12.1 18.0" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                  <path d="M16.9 17.0 C17.3 18.6 17.4 20.1 17.5 21.8" fill="none" stroke="black" stroke-width="1.4" stroke-linecap="round" />
                </mask>
              </defs>
              <path :mask="`url(#busttop-cutout-${dock.pane})`" d="M12 2.4 C9.1 2.4 7.7 4.4 7.5 6.8 C7.3 8.4 6.6 9.8 6.4 10.7 C7.3 11.4 8.5 11.5 9.6 11.1 L9.6 12.6 C6.5 13.1 5.0 14.5 4.4 17.5 L3.8 21.5 L20.2 21.5 L19.6 17.5 C19.0 14.5 17.5 13.1 14.4 12.6 L14.4 11.1 C15.5 11.5 16.7 11.4 17.6 10.7 C17.4 9.8 16.7 8.4 16.5 6.8 C16.3 4.4 14.9 2.4 12 2.4 Z" fill="currentColor" />
            </svg>
          </button>

          <!-- バストアップAI(骨格顔+ONNX胸)自動追従 -->
          <button
            v-if="aiUseOnnx"
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'bustup2' }"
            @click.stop="toggleTrackingMode('bustup2', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'bustup2' ? 'バストアップAI自動追従 ON (クリックでOFF)' : 'バストアップAI自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
              <defs>
                <mask :id="`bustup2-cutout-${dock.pane}`">
                  <rect x="0" y="0" width="24" height="24" fill="white" />
                  <path d="M7.1 17.0 C6.7 18.6 6.6 20.1 6.5 21.8" fill="none" stroke="black" stroke-width="1.4" stroke-linecap="round" />
                  <path d="M8.0 16.0 A2.4 2.5 0 0 0 12.1 18.0" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                  <text x="13.8" y="21.2" fill="black" stroke="black" stroke-width="2.4" stroke-linejoin="round" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                </mask>
              </defs>
              <path :mask="`url(#bustup2-cutout-${dock.pane})`" d="M12 2.4 C9.1 2.4 7.7 4.4 7.5 6.8 C7.3 8.4 6.6 9.8 6.4 10.7 C7.3 11.4 8.5 11.5 9.6 11.1 L9.6 12.6 C6.5 13.1 5.0 14.5 4.4 17.5 L3.8 21.5 L20.2 21.5 L19.6 17.5 C19.0 14.5 17.5 13.1 14.4 12.6 L14.4 11.1 C15.5 11.5 16.7 11.4 17.6 10.7 C17.4 9.8 16.7 8.4 16.5 6.8 C16.3 4.4 14.9 2.4 12 2.4 Z" fill="currentColor" />
              <text x="13.8" y="21.2" fill="currentColor" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
            </svg>
          </button>

          <!-- 上半身(頭からVゾーン)自動追従 -->
          <button
            v-if="!aiUseOnnx"
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'upper' }"
            @click.stop="toggleTrackingMode('upper', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'upper' ? '上半身自動追従 ON (クリックでOFF)' : '上半身自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
              <defs>
                <mask :id="`upper-cutout-${dock.pane}`">
                  <rect x="0" y="0" width="24" height="24" fill="white" />
                  <path d="M8.4 17.8 L12.0 21.0 L15.6 17.8" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
                  <path d="M12.0 21.0 L12.0 22.4" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                </mask>
              </defs>
              <path :mask="`url(#upper-cutout-${dock.pane})`" d="M12 1.6 C9.8 1.6 8.8 3.2 8.6 5.0 C8.4 6.2 7.8 7.2 7.6 7.8 C8.4 8.3 9.4 8.4 10.2 8.0 L10.2 9.2 C7.6 9.6 6.2 10.6 5.8 12.6 C5.6 13.6 6.1 14.4 6.8 15.0 C7.5 16.0 7.6 17.2 6.8 18.8 C6.1 20.1 5.9 21.2 5.9 22.0 L18.1 22.0 C18.1 21.2 17.9 20.1 17.2 18.8 C16.4 17.2 16.5 16.0 17.2 15.0 C17.9 14.4 18.4 13.6 18.2 12.6 C17.8 10.6 16.4 9.6 13.8 9.2 L13.8 8.0 C14.6 8.4 15.6 8.3 16.4 7.8 C16.2 7.2 15.6 6.2 15.4 5.0 C15.2 3.2 14.2 1.6 12 1.6 Z" fill="currentColor" />
            </svg>
          </button>

          <!-- 上半身AI(骨格顔+ONNX Vゾーン)自動追従 -->
          <button
            v-if="aiUseOnnx"
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'upper2' }"
            @click.stop="toggleTrackingMode('upper2', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'upper2' ? '上半身AI自動追従 ON (クリックでOFF)' : '上半身AI自動追従 OFF (クリックでON)'}`"
          >
            <svg class="bust-icon-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
              <defs>
                <mask :id="`upper2-cutout-${dock.pane}`">
                  <rect x="0" y="0" width="24" height="24" fill="white" />
                  <path d="M8.4 17.8 L12.0 21.0 L15.6 17.8" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
                  <path d="M12.0 21.0 L12.0 22.4" fill="none" stroke="black" stroke-width="1.35" stroke-linecap="round" />
                  <text x="13.8" y="21.2" fill="black" stroke="black" stroke-width="2.4" stroke-linejoin="round" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
                </mask>
              </defs>
              <path :mask="`url(#upper2-cutout-${dock.pane})`" d="M12 1.6 C9.8 1.6 8.8 3.2 8.6 5.0 C8.4 6.2 7.8 7.2 7.6 7.8 C8.4 8.3 9.4 8.4 10.2 8.0 L10.2 9.2 C7.6 9.6 6.2 10.6 5.8 12.6 C5.6 13.6 6.1 14.4 6.8 15.0 C7.5 16.0 7.6 17.2 6.8 18.8 C6.1 20.1 5.9 21.2 5.9 22.0 L18.1 22.0 C18.1 21.2 17.9 20.1 17.2 18.8 C16.4 17.2 16.5 16.0 17.2 15.0 C17.9 14.4 18.4 13.6 18.2 12.6 C17.8 10.6 16.4 9.6 13.8 9.2 L13.8 8.0 C14.6 8.4 15.6 8.3 16.4 7.8 C16.2 7.2 15.6 6.2 15.4 5.0 C15.2 3.2 14.2 1.6 12 1.6 Z" fill="currentColor" />
              <text x="13.8" y="21.2" fill="currentColor" font-size="8.0" font-weight="900" font-family="sans-serif">AI</text>
            </svg>
          </button>

          <!-- 全身自動追従 -->
          <button
            type="button"
            class="track-dock-btn"
            :class="{ 'is-active': paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'body' }"
            @click.stop="toggleTrackingMode('body', dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}${paneTrack[dock.pane].enabled && paneTrack[dock.pane].targetType === 'body' ? '全身自動追従 ON (クリックでOFF)' : '全身自動追従 OFF (クリックでON)'}`"
          >
            <span class="material-icons">accessibility_new</span>
          </button>
          </div>

          <!-- 人物切替（複数人検出時のみ表示・独立ボタン） -->
          <button
            v-if="paneTrack[dock.pane].enabled && paneTrack[dock.pane].detectedPersonCount >= 2"
            type="button"
            class="track-dock-standalone-btn is-person-switch"
            @click.stop="switchTrackedPerson(dock.pane)"
            :title="`${dock.label ? dock.label + ': ' : ''}人物切替 (${paneTrack[dock.pane].selectedPersonIdx + 1}/${paneTrack[dock.pane].detectedPersonCount})`"
          >
            <span class="material-icons">people</span>
            <span class="person-switch-count">{{ paneTrack[dock.pane].selectedPersonIdx + 1 }}/{{ paneTrack[dock.pane].detectedPersonCount }}</span>
          </button>

          <!-- 認識枠・骨格表示 ON/OFF（独立ボタン） -->
          <button
            v-if="dock.side === 'right'"
            type="button"
            class="track-dock-standalone-btn"
            :class="{ 'is-active': isPoseDebug }"
            @click.stop="togglePoseDebug"
            :title="isPoseDebug ? '認識枠・骨格表示 ON (クリックでOFF)' : '認識枠・骨格表示 OFF (クリックでON)'"
          >
            <span class="material-icons">center_focus_weak</span>
          </button>
        </div>
      </template>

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
          <div class="left-controls">
            <button class="ctrl-btn" @click="togglePlay">
              <span class="material-icons">{{ isPaused ? 'play_arrow' : 'pause' }}</span>
            </button>
            <button class="ctrl-btn" @click="onStop">
              <span class="material-icons">stop</span>
            </button>
            <button class="ctrl-btn" @click="onRewind">
              <span class="material-icons">replay_10</span>
            </button>
            <button class="ctrl-btn" @click="onFastForward">
              <span class="material-icons">forward_10</span>
            </button>
          </div>

          <div class="right-controls">
            <!-- VR / Flat モード切替ボタン -->
            <button
              class="ctrl-btn mode-toggle-btn"
              :class="{ 'is-active': viewMode === 'flat' }"
              @click.stop="toggleViewMode"
              :title="viewMode === 'vr' ? 'Flat (2D) モードに切替' : 'VR モードに切替'"
            >
              <span class="mode-badge">{{ viewMode === 'vr' ? 'VR' : 'Flat' }}</span>
            </button>

            <!-- VR 投影方式切替ボタン (180 SBS / Fisheye 190) -->
            <button
              v-if="viewMode === 'vr'"
              class="ctrl-btn mode-toggle-btn"
              :class="{ 'is-active': vrProjectionMode === 'fisheye190' }"
              @click.stop="toggleVrProjectionMode"
              :title="vrProjectionMode === 'fisheye190' ? 'SBS 180° 表示に切替' : 'Fisheye 190° 表示に切替'"
            >
              <span class="mode-badge">{{ vrProjectionMode === 'fisheye190' ? 'F190' : '180' }}</span>
            </button>

            <!-- 背面映像の表示切替ボタン -->
            <button
              v-if="viewMode === 'vr'"
              class="ctrl-btn" 
              :class="{ 'is-active': isRearVisible }"
              @click.stop="toggleRearMesh" 
              title="背面映像の表示/非表示"
            >
              <span class="material-icons">
                {{ isRearVisible ? 'visibility' : 'visibility_off' }}
              </span>
            </button>

            <!-- 1. ゆがみ補正ボタン (ズーム)：焦点を絞る表現 -->
            <button
              v-if="viewMode === 'vr'"
              class="ctrl-btn" 
              :class="{ 'is-active': isDistortionCorrected }"
              @click.stop="setDistortion(true)" 
              title="ゆがみ補正 (ズーム)"
            >
              <span class="material-icons">center_focus_strong</span>
            </button>

            <!-- 2. 標準表示ボタン（広角）：広い範囲を表現 -->
            <button
              v-if="viewMode === 'vr'"
              class="ctrl-btn" 
              :class="{ 'is-active': !isDistortionCorrected }"
              @click.stop="setDistortion(false)" 
              title="標準表示 (広角)"
            >
              <span class="material-icons">view_in_ar</span>
            </button>

            <!-- FOVズームモード切替ボタン (ON時はCtrlなしでホイール拡大/縮小) -->
            <button
              v-if="viewMode === 'vr'"
              class="ctrl-btn"
              :class="{ 'is-active': isFovZoomMode }"
              @click.stop="toggleFovZoomMode"
              :title="isFovZoomMode ? 'ズームモード ON (ホイールで拡大/縮小)' : 'ズームモード OFF (Ctrl+ホイールで拡大/縮小)'"
            >
              <span class="material-icons">zoom_in</span>
            </button>

            <!-- 最大ズームボタン (最小FOV 15°) -->
            <button
              v-if="viewMode === 'vr'"
              class="ctrl-btn mode-toggle-btn"
              :class="{ 'is-active': currentFov <= minFov }"
              @click.stop="setFov(minFov)"
              title="最大ズーム (FOV 15°)"
            >
              <span class="mode-badge">MAX</span>
            </button>

            <!-- 最小ズームボタン (最大FOV 100°) -->
            <button
              v-if="viewMode === 'vr'"
              class="ctrl-btn mode-toggle-btn"
              :class="{ 'is-active': currentFov >= maxFov }"
              @click.stop="setFov(maxFov)"
              title="最小ズーム (FOV 100°)"
            >
              <span class="mode-badge">MIN</span>
            </button>

            <!-- 拡大縮小率チューニングモード切替 + 現在倍率表示 -->
            <button
              v-if="viewMode === 'vr'"
              class="ctrl-btn mode-toggle-btn zoom-tuning-btn"
              :class="{ 'is-active': isZoomTuningMode }"
              @click.stop="toggleZoomTuningMode"
              title="拡大縮小率チューニングモード (現在倍率表示 & 調整)"
            >
              <span class="material-icons">tune</span>
              <span class="mode-badge zoom-ratio-badge">{{ totalZoomLabel }}</span>
            </button>

            <button
              class="ctrl-btn mode-toggle-btn"
              :class="{ 'is-active': isAutoEnhance }"
              @click.stop="toggleAutoEnhance"
              :title="isAutoEnhance ? '自動明るさ・コントラスト調整: ON (クリックでOFF)' : '自動明るさ・コントラスト調整: OFF (クリックでON)'"
            >
              <span class="material-icons">auto_fix_high</span>
              <span class="mode-badge">AUTO</span>
            </button>

            <button v-if="viewMode === 'vr'" class="ctrl-btn" @click.stop="onRecenter" title="正面に戻す">
              <span class="material-icons">home</span>
            </button>
            <button class="ctrl-btn" :class="{ 'is-active': isMuted }" @click="onToggleMute">
              <span class="material-icons">{{ isMuted ? 'volume_off' : 'volume_up' }}</span>
            </button>
            <input type="range" class="volume-bar" min="0" max="1" step="0.1" @input="onVolumeChange">
            <button class="ctrl-btn" @click="onToggleFullScreen">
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
import { detectBestFace, detectBestMouth, detectBackOfHeadByPose, detectBustByPose, detectBustTopByPose, detectUpperBodyByPose, detectTorsoByPose, detectBodyByPose, detectVzoneByPose, getForwardLeanCupMultiplier, mergeHeadAndBustBoxes, mergeHeadAndVzoneBoxes, cropCandidateThumbnail, warmupFaceTrackerModels, setPoseConfidenceThreshold } from '@/utils/faceTracker';
import { detectFacesWithYuNet } from '@/utils/yunetDetector';
import { extractFaceRecEmbedding, extractFaceRecEmbeddingFromImage, compareFaceRecEmbeddings, getCachedActorFaceEmbeddings, setCachedActorFaceEmbeddings } from '@/utils/faceRecognizer';
import { detectBestBust, detectBestVzone, detectBestBustAndVzone, buildTorsoFromOnnx, warmupBustTrackerModel } from '@/utils/bustTracker';
import { VisualRoiTracker } from '@/utils/roiTracker';
import { calculateTileHeight, parseThumbnailParams } from '@/utils/thumbnailSprite';

const POSE_DEBUG_CONNECTIONS = [
  // 顔（簡易）
  [0, 2], [0, 5], [2, 5], [9, 10],
  // 胴体
  [11, 12], [11, 23], [12, 24], [23, 24],
  // 腕
  [11, 13], [13, 15], [12, 14], [14, 16],
  // 脚
  [23, 25], [25, 27], [27, 29], [27, 31],
  [24, 26], [26, 28], [28, 30], [28, 32]
];

function createPaneTrackConfig (defaultType = 'face') {
  const ratioFace = 0.60;
  const ratioMouth = 0.35;
  const ratioBustTop = 0.62;
  const ratioBustUp2 = 0.65;
  const ratioTorso = 0.65;
  const ratioUpper = 0.70;
  const ratioUpper2 = 0.72;
  const ratioBust = 0.45;
  const ratioVzone = 0.45;
  const ratioBody = 0.80;
  const targetRatio = defaultType === 'body'
    ? ratioBody
    : (defaultType === 'upper2'
        ? ratioUpper2
        : (defaultType === 'upper'
            ? ratioUpper
            : (defaultType === 'torso'
                ? ratioTorso
                : (defaultType === 'bustup2'
                    ? ratioBustUp2
                    : (defaultType === 'busttop'
                        ? ratioBustTop
                        : (defaultType === 'bust'
                            ? ratioBust
                            : (defaultType === 'vzone'
                                ? ratioVzone
                                : (defaultType === 'mouth' ? ratioMouth : ratioFace))))))));
  return {
    enabled: false,
    targetType: defaultType,
    targetRatio,
    ratioFace,
    ratioMouth,
    ratioBustTop,
    ratioBustUp2,
    ratioTorso,
    ratioUpper,
    ratioUpper2,
    ratioBust,
    ratioVzone,
    ratioBody,
    detected: false,
    detectedPersonCount: 0,
    selectedPersonIdx: 0,
    bustMode: 'pose'
  };
}

function createPaneRuntime () {
  return {
    lastDetectAt: 0,
    lastOnnxAt: 0,
    lastOnnxHitAt: 0,
    lastOnnxWorldPoint: null,
    lastOnnxBustBox: null,
    lastOnnxBustBoxAt: 0,
    lastOnnxVzoneBox: null,
    lastOnnxVzoneBoxAt: 0,
    detectedPersons: [],
    lastYuNetFaces: [],
    lastYuNetFacesAt: 0,
    multiPersonSeenAt: 0,
    multiPersonConfirmCount: 0,
    personWorldPoint: null,
    lockedPersonWorldPoint: null,
    lockedPersonSide: null,
    sideMidWorldPoint: null,
    lockedFaceEmbeddings: [],
    personSimTracks: [],
    lastEmbedderAt: 0,
    lastFaceSampleAt: 0,
    lockLostAt: 0,
    switchAvoidWorldPoint: null,
    switchAvoidUntil: 0,
    vzoneStablePoseAnchor: null,
    initialSearchPending: false,
    initialMissCount: 0,
    fallbackStage: 0,
    pendingRestoreTargetType: null,
    pendingRestoreAt: 0,
    pendingRestoreStageDetectedAt: 0,
    poseMissCount: 0,
    poseSpikeCount: 0,
    poseRecoverCount: 0,
    stableDetectStreak: 0,
    instabilityScore: 0,
    lastDelta: null,
    recoverUntil: 0,
    lastCorrectionAt: 0,
    lastPoseAt: 0,
    lastStepAt: 0,
    pauseUntil: 0,
    lastCenter: null,
    smoothHeight: null,
    zoomTriggerCount: 0,
    targetAngles: null,
    targetFov: null,
    targetDist: null,
    upperLostCount: 0,
    roiWorldPoint: null,
    roiLastFov: null,
    roiStepCount: 0,
    roiAnchorAngles: null,
    poseCorrectionActive: false,
    debugPose: null,
    roiCanvas: null,
    roiCtx: null,
    roiTracker: null,
    onnxUnavailable: false,
    onnxMissCount: 0
  };
}

const BUST_SETTINGS_STORAGE_KEY = 'xbvr_vr180_bust_settings';
const PART_ZOOM_RATIOS_STORAGE_KEY = 'xbvr_vr180_part_zoom_ratios';
const ZOOM_TUNING_SETTINGS_STORAGE_KEY = 'xbvr_vr180_zoom_tuning';

function createDefaultPartRatios () {
  return {
    ratioFace: 0.60,
    ratioMouth: 0.35,
    ratioBustTop: 0.62,
    ratioBustUp2: 0.65,
    ratioTorso: 0.65,
    ratioUpper: 0.70,
    ratioUpper2: 0.72,
    ratioBust: 0.45,
    ratioVzone: 0.45,
    ratioBody: 0.80
  };
}

const PART_RATIO_BOUNDS = {
  torso: { min: 0.65, max: 1.20 },
  busttop: { min: 0.62, max: 1.20 },
  bustup2: { min: 0.65, max: 1.20 },
  upper: { min: 0.70, max: 1.20 },
  upper2: { min: 0.72, max: 1.20 },
  body: { min: 0.80, max: 1.20 }
};

function getPartRatioBounds (type) {
  return PART_RATIO_BOUNDS[type] || { min: 0.15, max: 0.90 };
}

const RATIO_FIELD_TO_TYPE = {
  ratioTorso: 'torso',
  ratioBustTop: 'busttop',
  ratioBustUp2: 'bustup2',
  ratioUpper: 'upper',
  ratioUpper2: 'upper2',
  ratioBody: 'body'
};

function sanitizePartRatios (src, fallback) {
  const out = { ...fallback };
  if (!src || typeof src !== 'object') return out;
  Object.keys(fallback).forEach(k => {
    const num = Number(src[k]);
    if (Number.isFinite(num)) {
      const bounds = getPartRatioBounds(RATIO_FIELD_TO_TYPE[k]);
      out[k] = Math.max(bounds.min, Math.min(bounds.max, num));
    }
  });
  return out;
}

function loadPartZoomRatios () {
  const def = createDefaultPartRatios();
  try {
    const raw = localStorage.getItem(PART_ZOOM_RATIOS_STORAGE_KEY);
    if (!raw) return { left: { ...def }, right: { ...def } };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { left: { ...def }, right: { ...def } };
    return {
      left: sanitizePartRatios(parsed.left, def),
      right: sanitizePartRatios(parsed.right, def)
    };
  } catch (e) {
    return { left: { ...def }, right: { ...def } };
  }
}

function applyPartRatiosToPaneConfig (cfg, ratios) {
  if (!cfg || !ratios) return cfg;
  Object.assign(cfg, ratios);
  const typeMap = {
    body: cfg.ratioBody,
    upper2: cfg.ratioUpper2,
    upper: cfg.ratioUpper,
    torso: cfg.ratioTorso,
    bustup2: cfg.ratioBustUp2,
    busttop: cfg.ratioBustTop,
    bust: cfg.ratioBust,
    vzone: cfg.ratioVzone,
    mouth: cfg.ratioMouth,
    face: cfg.ratioFace
  };
  cfg.targetRatio = typeMap[cfg.targetType] != null ? typeMap[cfg.targetType] : cfg.ratioFace;
  return cfg;
}

function loadBustSettings () {
  const defaults = {
    aiUseOnnx: true,
    bustUsePose: true,
    vzoneUsePose: true,
    bustVerticalOffset: 0.45,
    bustAutoOffset: true
  };
  try {
    const raw = localStorage.getItem(BUST_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    const legacyOnnx = typeof parsed.bustUseOnnx === 'boolean'
      ? parsed.bustUseOnnx
      : (typeof parsed.vzoneUseOnnx === 'boolean' ? parsed.vzoneUseOnnx : defaults.aiUseOnnx);
    return {
      aiUseOnnx: typeof parsed.aiUseOnnx === 'boolean' ? parsed.aiUseOnnx : legacyOnnx,
      bustUsePose: typeof parsed.bustUsePose === 'boolean' ? parsed.bustUsePose : defaults.bustUsePose,
      vzoneUsePose: typeof parsed.vzoneUsePose === 'boolean' ? parsed.vzoneUsePose : defaults.vzoneUsePose,
      bustVerticalOffset: typeof parsed.bustVerticalOffset === 'number'
        ? Math.max(0.15, Math.min(0.55, parsed.bustVerticalOffset))
        : defaults.bustVerticalOffset,
      bustAutoOffset: typeof parsed.bustAutoOffset === 'boolean' ? parsed.bustAutoOffset : defaults.bustAutoOffset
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
    faceTrackAutoZoom: true,
    faceTrackSpeed: 1.8,
    faceTrackZoomSpeed: 0.8,
    faceTrackZoomDeadzone: 0.05,
    faceTrackDeadzone: 0.06,
    faceTrackIntervalMs: 250,
    faceTrackHoldOnLost: true,
    faceTrackBackView: true,
    faceTrackPoseConfidence: 0.50,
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
      faceTrackAutoZoom: typeof parsed.faceTrackAutoZoom === 'boolean' ? parsed.faceTrackAutoZoom : defaults.faceTrackAutoZoom,
      faceTrackSpeed: typeof parsed.faceTrackSpeed === 'number' ? Math.max(0.5, Math.min(5.0, parsed.faceTrackSpeed)) : defaults.faceTrackSpeed,
      faceTrackZoomSpeed: typeof parsed.faceTrackZoomSpeed === 'number' ? Math.max(0.2, Math.min(3.0, parsed.faceTrackZoomSpeed)) : defaults.faceTrackZoomSpeed,
      faceTrackZoomDeadzone: typeof parsed.faceTrackZoomDeadzone === 'number' ? Math.max(0.03, Math.min(0.25, parsed.faceTrackZoomDeadzone)) : defaults.faceTrackZoomDeadzone,
      faceTrackDeadzone: typeof parsed.faceTrackDeadzone === 'number' ? Math.max(0.0, Math.min(0.20, parsed.faceTrackDeadzone)) : defaults.faceTrackDeadzone,
      faceTrackIntervalMs: typeof parsed.faceTrackIntervalMs === 'number' ? Math.max(100, Math.min(1500, Math.round(parsed.faceTrackIntervalMs / 50) * 50)) : defaults.faceTrackIntervalMs,
      faceTrackHoldOnLost: typeof parsed.faceTrackHoldOnLost === 'boolean' ? parsed.faceTrackHoldOnLost : defaults.faceTrackHoldOnLost,
      faceTrackBackView: typeof parsed.faceTrackBackView === 'boolean' ? parsed.faceTrackBackView : defaults.faceTrackBackView,
      faceTrackPoseConfidence: typeof parsed.faceTrackPoseConfidence === 'number'
        ? Math.max(0.20, Math.min(0.90, Math.round(parsed.faceTrackPoseConfidence * 20) / 20))
        : defaults.faceTrackPoseConfidence,
      hasCustomDistLimits: typeof parsed.tuningMinDist === 'number' || typeof parsed.tuningMaxDist === 'number'
    };
  } catch (e) {
    return defaults;
  }
}

export default {
  props: {
    // fileId: { type: Number, default: null } // 廃止
    file: { type: Object, default: null },      // 新設: Details.vue 等から渡されるオブジェクト
    disableAutoplay: { type: Boolean, default: false },
    doubleAngle: { type: Boolean, default: false },
    doubleAngleLeftRatio: { type: Number, default: 30 },
    actorCupSize: { type: String, default: '' },
    castActors: { type: Array, default: () => [] }
  },
  data() {
    const savedBustSettings = loadBustSettings();
    const savedPartRatios = loadPartZoomRatios();
    const savedZoomTuning = loadZoomTuningSettings();
    return {
      isReady: false,
      isPaused: true,
      isMuted: true,
      currentVolume: 1.0,   // 現在の音量（0.0 〜 1.0）
      lastVolume: 1.0,       // ミュート解除時に戻すための音量保存用
      isSeeking: false, // シークバーをドラッグ中かどうか
      isBuffering: false,  // 動画ロード（バッファリング）中
      isDragging: false,
      dragStartX: 0,
      dragStartY: 0,
      liveFaceThumbs: [],
      lastFaceThumbAt: 0,
      lockedCastActorId: null,
      selectedLiveFaceSide: null,
      castLockLoading: false,
      personLockPreview: null,
      isRearVisible: true, // 初期状態は表示
      rearVisibleBeforeFaceTrack: null,
      viewMode: 'vr', // 'vr' | 'flat'
      vrProjectionMode: '180_sbs', // '180_sbs' | 'fisheye190'
      isAutoEnhance: localStorage.getItem('xbvr_vrplayer_auto_enhance') === 'true',
      enhanceBrightness: 1.0,
      enhanceContrast: 1.0,
      enhanceHighlightCompress: 0.0,
      targetEnhanceBrightness: 1.0,
      targetEnhanceContrast: 1.0,
      targetEnhanceHighlightCompress: 0.0,
      autoEnhanceTimer: null,
      autoEnhanceTimeline: null,
      mouseMoved: false,
      uiVisible: true,  // UIの表示状態
      uiTimer: null,    // 非表示用タイマー
      currentTime: 0,
      duration: 0,
      isDistortionCorrected: true,
      isFovZoomMode: false,
      defaultFov: 75,   // 標準の視野角（少しゆがむが広い）
      correctedFov: 50, // 補正後の視野角（ゆがみが少なく自然）
      minFov: savedZoomTuning.minFov,
      maxFov: savedZoomTuning.maxFov,
      currentFov: 50,
      isZoomTuningMode: false,
      currentDistance: 100,
      tuningMinDist: savedZoomTuning.tuningMinDist,
      tuningMaxDist: savedZoomTuning.tuningMaxDist,
      hasCustomDistLimits: savedZoomTuning.hasCustomDistLimits,
      activePane: 'left',
      isResizingSplit: false,
      aiUseOnnx: savedBustSettings.aiUseOnnx,
      bustUsePose: savedBustSettings.bustUsePose,
      vzoneUsePose: savedBustSettings.vzoneUsePose,
      bustVerticalOffset: savedBustSettings.bustVerticalOffset,
      bustAutoOffset: savedBustSettings.bustAutoOffset,
      faceTrackAutoZoom: savedZoomTuning.faceTrackAutoZoom,
      faceTrackSpeed: savedZoomTuning.faceTrackSpeed,
      faceTrackZoomSpeed: savedZoomTuning.faceTrackZoomSpeed,
      faceTrackZoomDeadzone: savedZoomTuning.faceTrackZoomDeadzone,
      faceTrackDeadzone: savedZoomTuning.faceTrackDeadzone,
      faceTrackIntervalMs: savedZoomTuning.faceTrackIntervalMs,
      faceTrackHoldOnLost: savedZoomTuning.faceTrackHoldOnLost,
      faceTrackBackView: savedZoomTuning.faceTrackBackView,
      faceTrackPoseConfidence: savedZoomTuning.faceTrackPoseConfidence,
      doubleAngleSeparatePersons: true,
      faceTrackPane: 'left',
      isPoseDebug: false,
      faceTrackBusy: false,
      faceTrackCanvas: null,
      faceTrackCtx: null,
      faceEmbedCanvas: null,
      faceEmbedCtx: null,
      paneTrack: {
        left: applyPartRatiosToPaneConfig(createPaneTrackConfig('face'), savedPartRatios.left),
        right: applyPartRatiosToPaneConfig(createPaneTrackConfig('face'), savedPartRatios.right)
      },
      paneRuntime: {
        left: createPaneRuntime(),
        right: createPaneRuntime()
      },
      roiWorldPoint: null,
      roiLastFov: null,
      roiStepCount: 0,
      vr: { 
        renderer: null, 
        scene: null, 
        camera: null, 
        controls: null,
        cameraRight: null,
        controlsRight: null,
        detectCamera: null,
        animationId: null,
        videoTexture: null, // テクスチャ更新用に保持
        hasNewVideoFrame: true,
        lastRenderedVideoTime: -1,
        videoFrameCallbackId: null,
        renderSize: null
      },
      resizeObserver: null,
      //for Sprite
      hoverTime: 0,
      spriteConfig: null, // spriteParamsの結果を保持
      thumbnailStyle: {
        display: 'none',
        left: '0px',
        width: '0px',
        height: '0px',
        backgroundImage: '',
        backgroundPosition: '0px 0px',
        backgroundSize: '0px 0px'
      },
    };
  },
  watch: {
    //fileId: 'updateVideoSource'
    file: {
      immediate: true,
      handler(newFile, oldFile) {
        if (newFile && (!oldFile || newFile.id !== oldFile.id)) {
          this.updateVideoSource(newFile);
        }
      }
    },
    aiUseOnnx() {
      this.saveBustSettings();
    },
    bustUsePose() {
      this.saveBustSettings();
    },
    vzoneUsePose() {
      this.saveBustSettings();
    },
    bustVerticalOffset() {
      this.saveBustSettings();
    },
    bustAutoOffset() {
      this.saveBustSettings();
    },
    faceTrackAutoZoom() {
      this.saveZoomTuningSettings();
    },
    faceTrackSpeed() {
      this.saveZoomTuningSettings();
    },
    faceTrackZoomSpeed() {
      this.saveZoomTuningSettings();
    },
    faceTrackZoomDeadzone() {
      this.saveZoomTuningSettings();
    },
    faceTrackDeadzone() {
      this.saveZoomTuningSettings();
    },
    faceTrackIntervalMs() {
      this.saveZoomTuningSettings();
    },
    faceTrackHoldOnLost() {
      this.saveZoomTuningSettings();
    },
    faceTrackBackView() {
      this.saveZoomTuningSettings();
    },
    faceTrackPoseConfidence(val) {
      setPoseConfidenceThreshold(val);
      this.saveZoomTuningSettings();
    },
    doubleAngle(enabled) {
      if (!enabled) {
        this.activePane = 'left';
        this.faceTrackPane = 'left';
        this.paneTrack.right.enabled = false;
        this.resetTrackingRuntimeState('right');
        this.syncRearMeshForTracking();
        this.stopSplitResize();
      } else if (this.vr.cameraRight && this.vr.controlsRight) {
        const targetFov = this.isDistortionCorrected ? this.correctedFov : this.defaultFov;
        this.vr.cameraRight.fov = targetFov;
        this.vr.cameraRight.position.set(100, 0, 0);
        this.vr.cameraRight.lookAt(0, 0, 0);
        this.vr.cameraRight.updateProjectionMatrix();
        this.vr.controlsRight.target.set(0, 0, 0);
        this.vr.controlsRight.update();
      }
      this.needsUpdate = true;
      this.$nextTick(() => this.handleResize());
    },
    doubleAngleLeftRatio() {
      this.needsUpdate = true;
    }
  },
  computed: {
    fovZoomRatio() {
      const baseFov = this.isDistortionCorrected ? this.correctedFov : this.defaultFov;
      const denom = Math.tan((Math.max(1, Number(this.currentFov) || baseFov) * Math.PI) / 360);
      if (!denom) return 1;
      return Math.tan((baseFov * Math.PI) / 360) / denom;
    },
    distZoomRatio() {
      return 1100 / (1000 + (Number(this.currentDistance) || 100));
    },
    totalZoomRatio() {
      return this.fovZoomRatio * this.distZoomRatio;
    },
    totalZoomLabel() {
      return `${this.totalZoomRatio.toFixed(2)}x`;
    },
    videoEnhanceStyle() {
      if (!this.isAutoEnhance || this.viewMode !== 'flat') return {};
      return {
        filter: `brightness(${this.enhanceBrightness.toFixed(3)}) contrast(${this.enhanceContrast.toFixed(3)})`
      };
    },
    selectedTrackPane() {
      return this.doubleAngle && this.faceTrackPane === 'right' ? 'right' : 'left';
    },
    isFaceTracking: {
      get() {
        return this.paneTrack[this.selectedTrackPane].enabled;
      },
      set(val) {
        this.paneTrack[this.selectedTrackPane].enabled = !!val;
      }
    },
    faceTrackTargetType: {
      get() {
        return this.paneTrack[this.selectedTrackPane].targetType;
      },
      set(val) {
        this.paneTrack[this.selectedTrackPane].targetType = val;
      }
    },
    targetRatioBounds() {
      return getPartRatioBounds(this.faceTrackTargetType);
    },
    faceTrackTargetRatio: {
      get() {
        return this.paneTrack[this.selectedTrackPane].targetRatio;
      },
      set(val) {
        const cfg = this.paneTrack[this.selectedTrackPane];
        const bounds = getPartRatioBounds(cfg.targetType);
        const ratio = Math.max(bounds.min, Math.min(bounds.max, Number(val) || 0.45));
        cfg.targetRatio = ratio;
        this.syncRatioToTypeField(cfg, cfg.targetType, ratio);
        this.savePartZoomRatios();
      }
    },
    faceTrackDetected() {
      return this.paneTrack[this.selectedTrackPane].detected;
    },
    faceTrackBustMode() {
      return this.paneTrack[this.selectedTrackPane].bustMode;
    },
    currentEngineUsePose() {
      return this.faceTrackTargetType === 'vzone' ? this.vzoneUsePose : this.bustUsePose;
    },
    isAnyPaneTracking() {
      return this.paneTrack.left.enabled || (this.doubleAngle && this.paneTrack.right.enabled);
    },
    activeTrackPanes() {
      const list = [];
      if (this.paneTrack.left.enabled) list.push('left');
      if (this.doubleAngle && this.paneTrack.right.enabled) list.push('right');
      return list;
    },
    trackingDocks() {
      if (this.doubleAngle) {
        return [
          { side: 'left', pane: 'left', label: 'L' },
          { side: 'right', pane: 'right', label: 'R' }
        ];
      }
      return [{ side: 'right', pane: 'left', label: '' }];
    },
    targetSizeLabel() {
      if (this.faceTrackTargetType === 'body') return '全身サイズ目標 (ズーム率)';
      if (this.faceTrackTargetType === 'upper2') return '上半身AIサイズ目標 (ズーム率)';
      if (this.faceTrackTargetType === 'upper') return '上半身サイズ目標 (ズーム率)';
      if (this.faceTrackTargetType === 'torso') return this.aiUseOnnx ? 'トルソーAIサイズ目標 (ズーム率)' : 'トルソーサイズ目標 (ズーム率)';
      if (this.faceTrackTargetType === 'bustup2') return 'バストアップAIサイズ目標 (ズーム率)';
      if (this.faceTrackTargetType === 'busttop') return 'バストアップサイズ目標 (ズーム率)';
      if (this.faceTrackTargetType === 'vzone') return 'Vゾーンサイズ目標 (ズーム率)';
      if (this.faceTrackTargetType === 'bust') return 'バストサイズ目標 (ズーム率)';
      if (this.faceTrackTargetType === 'mouth') return '口サイズ目標 (ズーム率)';
      return '顔サイズ目標 (ズーム率)';
    },
    targetRatioStandardLabel() {
      if (this.faceTrackTargetType === 'body') return '標準 (80%)';
      if (this.faceTrackTargetType === 'upper2') return '標準 (72%)';
      if (this.faceTrackTargetType === 'upper') return '標準 (70%)';
      if (this.faceTrackTargetType === 'torso') return '標準 (65%)';
      if (this.faceTrackTargetType === 'bustup2') return '標準 (65%)';
      if (this.faceTrackTargetType === 'busttop') return '標準 (62%)';
      if (this.faceTrackTargetType === 'vzone') return '標準 (45%)';
      if (this.faceTrackTargetType === 'bust') return '標準 (45%)';
      if (this.faceTrackTargetType === 'mouth') return '標準 (35%)';
      return '標準 (60%)';
    },
    faceTrackBadgeLabel() {
      return this.getBadgeLabelForPane(this.selectedTrackPane);
    },
    resolvedActorCupSize() {
      if (this.actorCupSize) return this.actorCupSize;
      if (this.file && (this.file.actor_cup_size || this.file.cup_size)) {
        return String(this.file.actor_cup_size || this.file.cup_size);
      }
      return '';
    }
  },
  mounted() {
    this.initThree();
    if (this.file) {
      this.updateVideoSource(this.file);
    }
    
    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(this.$el);
    
    window.addEventListener('resize', this.handleResize);

    const container = this.$el.querySelector('.vr-canvas-container');
    if (container) {
      container.addEventListener('wheel', this.onDocumentMouseWheel, { passive: false, capture: true });
    }
    if (this.isAutoEnhance) {
      this.startAutoEnhanceLoop();
    }
    setPoseConfidenceThreshold(this.faceTrackPoseConfidence);
    this.scheduleTrackingModelWarmup();
  },

  beforeDestroy() {
    if (this._trackingWarmupTimer) {
      clearTimeout(this._trackingWarmupTimer);
      this._trackingWarmupTimer = null;
    }
    this._trackingWarmupCancelled = true;
    this.stopAutoEnhanceLoop();
    window.removeEventListener('resize', this.handleResize);
    if (this.resizeObserver) this.resizeObserver.disconnect();

    const container = this.$el.querySelector('.vr-canvas-container');
    if (container) {
      container.removeEventListener('wheel', this.onDocumentMouseWheel, { capture: true });
    }

    this.dispose();
  },

  methods: {
    scheduleTrackingModelWarmup() {
      this._trackingWarmupCancelled = false;
      if (!this.faceTrackCanvas && typeof document !== 'undefined') {
        this.faceTrackCanvas = document.createElement('canvas');
        this.faceTrackCanvas.width = 480;
        this.faceTrackCanvas.height = 360;
        this.faceTrackCtx = this.faceTrackCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (!this.faceEmbedCanvas && typeof document !== 'undefined') {
        this.faceEmbedCanvas = document.createElement('canvas');
        this.faceEmbedCanvas.width = 640;
        this.faceEmbedCanvas.height = 480;
        this.faceEmbedCtx = this.faceEmbedCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (this._trackingWarmupTimer) {
        clearTimeout(this._trackingWarmupTimer);
      }
      // 動画の初期ロード・初回フレーム描画が落ち着いたアイドル時間にAIモデルを段階的に事前ウォームアップ
      this._trackingWarmupTimer = setTimeout(async () => {
        this._trackingWarmupTimer = null;
        if (this._trackingWarmupCancelled) return;
        try {
          await warmupFaceTrackerModels();
        } catch (_) {
          // ignore
        }
        if (this._trackingWarmupCancelled || !this.aiUseOnnx) return;
        try {
          await warmupBustTrackerModel();
        } catch (_) {
          // ignore
        }
      }, 1200);
    },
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
      this.vr.detectCamera = new THREE.PerspectiveCamera(85, 4 / 3, 1, 20000);
      this.paneRuntime.left.roiTracker = new VisualRoiTracker();
      this.paneRuntime.right.roiTracker = new VisualRoiTracker();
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
      const clamped = Math.max(this.minFov, Math.min(this.maxFov, Number(val) || this.defaultFov));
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
      ;['left', 'right'].forEach(p => {
        const cfg = this.paneTrack[p];
        cfg.ratioFace = 0.60;
        cfg.ratioMouth = 0.35;
        cfg.ratioBustTop = 0.62;
        cfg.ratioBustUp2 = 0.65;
        cfg.ratioTorso = 0.65;
        cfg.ratioUpper = 0.70;
        cfg.ratioUpper2 = 0.72;
        cfg.ratioBust = 0.45;
        cfg.ratioVzone = 0.45;
        cfg.ratioBody = 0.80;
        cfg.targetRatio = this.getDefaultRatioForType(cfg.targetType, p);
        this.resetTrackingRuntimeState(p);
      });
      this.faceTrackAutoZoom = true;
      this.faceTrackSpeed = 1.8;
      this.faceTrackZoomSpeed = 0.8;
      this.faceTrackZoomDeadzone = 0.05;
      this.faceTrackDeadzone = 0.06;
      this.faceTrackIntervalMs = 250;
      this.faceTrackHoldOnLost = true;
      this.faceTrackBackView = true;
      this.faceTrackPoseConfidence = 0.50;
      this.aiUseOnnx = true;
      this.bustUsePose = true;
      this.vzoneUsePose = true;
      this.bustVerticalOffset = 0.45;
      this.bustAutoOffset = true;
      this.saveBustSettings();
      this.savePartZoomRatios();
      this.saveZoomTuningSettings();
      this.onRecenter();
      this.updateControlsDistanceLimits(true);
      this.currentDistance = 100;
      this.needsUpdate = true;
    },
    syncRearMeshForTracking() {
      if (this.isAnyPaneTracking) {
        if (this.rearVisibleBeforeFaceTrack === null) {
          this.rearVisibleBeforeFaceTrack = this.isRearVisible;
        }
        if (this.isRearVisible) {
          this.setRearMeshVisible(false);
        }
      } else {
        if (this.rearVisibleBeforeFaceTrack === true) {
          this.setRearMeshVisible(true);
        }
        this.rearVisibleBeforeFaceTrack = null;
      }
    },
    toggleFaceTracking(pane = null) {
      const targetPane = (pane === 'left' || pane === 'right') ? pane : this.selectedTrackPane;
      const cfg = this.paneTrack[targetPane];
      cfg.enabled = !cfg.enabled;
      this.resetTrackingRuntimeState(targetPane);
      this.paneRuntime[targetPane].pauseUntil = 0;
      this.syncRearMeshForTracking();
      if (cfg.enabled) {
        this.armInitialBodyFallback(targetPane);
        this.needsUpdate = true;
      }
      this.handleMouseMove();
    },
    armInitialBodyFallback(pane = null, stage = 0) {
      const targetPane = pane || this.selectedTrackPane;
      const cfg = this.paneTrack[targetPane];
      const rt = this.paneRuntime[targetPane];
      if (!cfg || !rt || !cfg.enabled) return;
      if (cfg.targetType === 'face' || cfg.targetType === 'mouth' || cfg.targetType === 'bust' || cfg.targetType === 'vzone') {
        rt.initialSearchPending = true;
        rt.initialMissCount = 0;
        rt.fallbackStage = stage;
      }
    },
    getDefaultRatioForType(type, pane = null) {
      const cfg = this.paneTrack[pane || this.selectedTrackPane];
      if (type === 'body') return cfg.ratioBody;
      if (type === 'upper2') return cfg.ratioUpper2;
      if (type === 'upper') return cfg.ratioUpper;
      if (type === 'torso') return cfg.ratioTorso;
      if (type === 'bustup2') return cfg.ratioBustUp2;
      if (type === 'busttop') return cfg.ratioBustTop;
      if (type === 'vzone') return cfg.ratioVzone;
      if (type === 'bust') return cfg.ratioBust;
      if (type === 'mouth') return cfg.ratioMouth;
      return cfg.ratioFace;
    },
    toggleTrackingMode(type, pane = null) {
      const next = (type === 'mouth' || type === 'bustup2' || type === 'busttop' || type === 'torso' || type === 'upper' || type === 'upper2' || type === 'bust' || type === 'vzone' || type === 'body') ? type : 'face';
      const targetPane = (pane === 'left' || pane === 'right')
        ? (this.doubleAngle ? pane : 'left')
        : this.selectedTrackPane;
      if (this.doubleAngle && (pane === 'left' || pane === 'right')) {
        this.faceTrackPane = pane;
      }
      const cfg = this.paneTrack[targetPane];
      if (cfg.enabled && cfg.targetType === next) {
        this.toggleFaceTracking(targetPane);
        return;
      }
      if (cfg.targetType !== next) {
        this.setFaceTrackTargetType(next, targetPane);
      }
      if (!cfg.enabled) {
        this.toggleFaceTracking(targetPane);
      }
    },
    onTrackDockWheel(event, pane = null) {
      if (!event || event.deltaY === 0) return;
      const targetPane = (this.doubleAngle && (pane === 'left' || pane === 'right'))
        ? pane
        : 'left';
      if (this.doubleAngle && (pane === 'left' || pane === 'right')) {
        this.faceTrackPane = pane;
      }
      const modes = this.aiUseOnnx
        ? ['face', 'mouth', 'bust', 'vzone', 'torso', 'bustup2', 'upper2', 'body']
        : ['face', 'mouth', 'bust', 'vzone', 'torso', 'busttop', 'upper', 'body'];
      const cfg = this.paneTrack[targetPane];
      const curIdx = modes.indexOf(cfg.targetType);
      const baseIdx = curIdx >= 0 ? curIdx : 0;
      const step = event.deltaY > 0 ? 1 : -1;
      const nextIdx = (baseIdx + step + modes.length) % modes.length;
      const nextType = modes[nextIdx];
      if (cfg.targetType !== nextType) {
        this.setFaceTrackTargetType(nextType, targetPane);
      }
      if (!cfg.enabled) {
        this.toggleFaceTracking(targetPane);
      }
      this.handleMouseMove();
    },
    onBadgeClick(paneKey) {
      const target = paneKey === 'right' && this.doubleAngle ? 'right' : 'left';
      if (this.isZoomTuningMode && this.faceTrackPane === target) {
        this.isZoomTuningMode = false;
      } else {
        this.faceTrackPane = target;
        this.isZoomTuningMode = true;
      }
      this.handleMouseMove();
    },
    getBadgeLabelForPane(paneKey) {
      const cfg = this.paneTrack[paneKey] || this.paneTrack.left;
      const rt = this.paneRuntime[paneKey];
      if ((cfg.targetType === 'upper' || cfg.targetType === 'body') && rt && rt.pendingRestoreTargetType) {
        const targetNames = {
          face: '顔',
          mouth: '口',
          bust: 'バスト',
          vzone: 'Vゾーン'
        };
        const stageName = cfg.targetType === 'upper' ? '上半身探索' : '全身探索';
        const nextName = targetNames[rt.pendingRestoreTargetType] || rt.pendingRestoreTargetType;
        return `${stageName} → ${nextName}`;
      }
      if (cfg.targetType === 'face') return '顔追従';
      if (cfg.targetType === 'mouth') return '口追従';
      const prefixMap = {
        body: '全身追従',
        upper2: '上半身AI追従',
        upper: '上半身追従',
        torso: this.aiUseOnnx ? 'トルソーAI追従' : 'トルソー追従',
        bustup2: 'バストアップAI追従',
        busttop: 'バストアップ追従',
        vzone: 'Vゾーン追従'
      };
      const prefix = prefixMap[cfg.targetType] || 'バスト追従';
      if (cfg.bustMode === 'hybrid') return `${prefix}(AI+骨格)`;
      if (cfg.bustMode === 'roi') return `${prefix}(追従)`;
      if (cfg.bustMode === 'face') return `${prefix}(顔)`;
      if (cfg.bustMode === 'onnx') return `${prefix}(AI認識)`;
      if (cfg.bustMode === 'recover') return `${prefix}(再探索)`;
      return `${prefix}(姿勢推定)`;
    },
    saveBustSettings() {
      try {
        localStorage.setItem(BUST_SETTINGS_STORAGE_KEY, JSON.stringify({
          aiUseOnnx: !!this.aiUseOnnx,
          bustUsePose: !!this.bustUsePose,
          vzoneUsePose: !!this.vzoneUsePose,
          bustVerticalOffset: Number(this.bustVerticalOffset) || 0.45,
          bustAutoOffset: !!this.bustAutoOffset
        }));
      } catch (e) {
        // ignore storage quota errors
      }
    },
    saveZoomTuningSettings() {
      try {
        localStorage.setItem(ZOOM_TUNING_SETTINGS_STORAGE_KEY, JSON.stringify({
          minFov: Number(this.minFov) || 15,
          maxFov: Number(this.maxFov) || 100,
          tuningMinDist: Number(this.tuningMinDist) || 10,
          tuningMaxDist: Number(this.tuningMaxDist) || 1200,
          faceTrackAutoZoom: !!this.faceTrackAutoZoom,
          faceTrackSpeed: Number(this.faceTrackSpeed) || 1.8,
          faceTrackZoomSpeed: Number(this.faceTrackZoomSpeed) || 0.8,
          faceTrackZoomDeadzone: Number(this.faceTrackZoomDeadzone) || 0.05,
          faceTrackDeadzone: Math.max(0, Math.min(0.20, Number(this.faceTrackDeadzone) || 0)),
          faceTrackIntervalMs: Math.max(100, Math.min(1500, Number(this.faceTrackIntervalMs) || 250)),
          faceTrackHoldOnLost: !!this.faceTrackHoldOnLost,
          faceTrackBackView: !!this.faceTrackBackView,
          faceTrackPoseConfidence: Math.max(0.20, Math.min(0.90, Number(this.faceTrackPoseConfidence) || 0.50))
        }));
      } catch (e) {
        // ignore storage quota errors
      }
    },
    setFaceTrackPane(pane) {
      this.faceTrackPane = pane === 'right' && this.doubleAngle ? 'right' : 'left';
      this.needsUpdate = true;
    },
    savePartZoomRatios() {
      try {
        const pick = (cfg) => ({
          ratioFace: cfg.ratioFace,
          ratioMouth: cfg.ratioMouth,
          ratioBustTop: cfg.ratioBustTop,
          ratioBustUp2: cfg.ratioBustUp2,
          ratioTorso: cfg.ratioTorso,
          ratioUpper: cfg.ratioUpper,
          ratioUpper2: cfg.ratioUpper2,
          ratioBust: cfg.ratioBust,
          ratioVzone: cfg.ratioVzone,
          ratioBody: cfg.ratioBody
        });
        localStorage.setItem(PART_ZOOM_RATIOS_STORAGE_KEY, JSON.stringify({
          left: pick(this.paneTrack.left),
          right: pick(this.paneTrack.right)
        }));
      } catch (e) {
        // ignore storage quota errors
      }
    },
    syncRatioToTypeField(cfg, type, ratio) {
      if (!cfg) return;
      if (type === 'bust') cfg.ratioBust = ratio;
      else if (type === 'bustup2') cfg.ratioBustUp2 = ratio;
      else if (type === 'busttop') cfg.ratioBustTop = ratio;
      else if (type === 'torso') cfg.ratioTorso = ratio;
      else if (type === 'upper2') cfg.ratioUpper2 = ratio;
      else if (type === 'upper') cfg.ratioUpper = ratio;
      else if (type === 'vzone') cfg.ratioVzone = ratio;
      else if (type === 'body') cfg.ratioBody = ratio;
      else if (type === 'mouth') cfg.ratioMouth = ratio;
      else cfg.ratioFace = ratio;
    },
    setFaceTrackTargetType(type, pane = null) {
      const next = (type === 'mouth' || type === 'bustup2' || type === 'busttop' || type === 'torso' || type === 'upper' || type === 'upper2' || type === 'bust' || type === 'vzone' || type === 'body') ? type : 'face';
      const targetPane = pane || this.selectedTrackPane;
      const cfg = this.paneTrack[targetPane];
      if (cfg.targetType === next) return;
      this.syncRatioToTypeField(cfg, cfg.targetType, cfg.targetRatio);
      this.savePartZoomRatios();
      cfg.targetRatio = this.getDefaultRatioForType(next, targetPane);
      cfg.targetType = next;
      this.resetTrackingRuntimeState(targetPane);
      if (cfg.enabled) {
        this.armInitialBodyFallback(targetPane);
      }
      this.needsUpdate = true;
    },
    toggleAiUseOnnx() {
      this.aiUseOnnx = !this.aiUseOnnx;
      ;['left', 'right'].forEach(p => {
        const cfg = this.paneTrack[p];
        if (!cfg) return;
        if (this.aiUseOnnx) {
          if (cfg.targetType === 'busttop') this.setFaceTrackTargetType('bustup2', p);
          else if (cfg.targetType === 'upper') this.setFaceTrackTargetType('upper2', p);
        } else {
          if (cfg.targetType === 'bustup2') this.setFaceTrackTargetType('busttop', p);
          else if (cfg.targetType === 'upper2') this.setFaceTrackTargetType('upper', p);
        }
        this.resetTrackingRuntimeState(p);
      });
      this.needsUpdate = true;
    },
    toggleBustEngine(engine, targetType = this.faceTrackTargetType) {
      if (engine === 'onnx') {
        this.toggleAiUseOnnx();
        return;
      }
      if (targetType === 'vzone') {
        this.vzoneUsePose = !this.vzoneUsePose;
      } else {
        this.bustUsePose = !this.bustUsePose;
      }
      this.resetTrackingRuntimeState('left');
      this.resetTrackingRuntimeState('right');
      this.needsUpdate = true;
    },
    resetTrackingRuntimeState(pane = null, preservePendingRestore = false) {
      const targetPane = pane || this.selectedTrackPane;
      const cfg = this.paneTrack[targetPane];
      const rt = this.paneRuntime[targetPane];
      cfg.detected = false;
      cfg.bustMode = 'pose';
      rt.lastCenter = null;
      rt.smoothHeight = null;
      rt.zoomTriggerCount = 0;
      rt.initialSearchPending = false;
      rt.initialMissCount = 0;
      if (!preservePendingRestore) {
        rt.fallbackStage = 0;
        rt.pendingRestoreTargetType = null;
        rt.pendingRestoreAt = 0;
        rt.pendingRestoreStageDetectedAt = 0;
      }
      rt.poseMissCount = 0;
      rt.poseSpikeCount = 0;
      rt.poseRecoverCount = 0;
      rt.stableDetectStreak = 0;
      rt.onnxMissCount = 0;
      rt.onnxUnavailable = false;
      rt.lastOnnxHitAt = 0;
      rt.lastOnnxWorldPoint = null;
      rt.lastOnnxBustBox = null;
      rt.lastOnnxBustBoxAt = 0;
      rt.lastOnnxVzoneBox = null;
      rt.lastOnnxVzoneBoxAt = 0;
      rt.detectedPersons = [];
      rt.lastYuNetFaces = [];
      rt.lastYuNetFacesAt = 0;
      rt.personSimTracks = [];
      rt.multiPersonSeenAt = 0;
      rt.multiPersonConfirmCount = 0;
      rt.personWorldPoint = null;
      rt.lockedPersonWorldPoint = null;
      rt.lockedPersonSide = null;
      rt.sideMidWorldPoint = null;
      // 出演者指定モード中はモード切替(顔↔バストアップ↔上半身)でも宣材写真ベクトルを維持して自動再照合する
      if (this.lockedCastActorId === null) {
        rt.lockedFaceEmbeddings = [];
        rt.pendingCastLock = false;
      } else if (Array.isArray(rt.lockedFaceEmbeddings) && rt.lockedFaceEmbeddings.length > 0) {
        rt.pendingCastLock = true;
      }
      if (pane === (this.selectedTrackPane || 'left') && Array.isArray(this.liveFaceThumbs)) {
        this.liveFaceThumbs = this.liveFaceThumbs.map(it => Object.assign({}, it, {
          isLocked: false,
          isCastMatched: false,
          similarity: null,
          rawSimilarity: null
        }));
      }
      rt.lastEmbedderAt = 0;
      rt.lastFaceSampleAt = 0;
      rt.lockLostAt = 0;
      rt.switchAvoidWorldPoint = null;
      rt.switchAvoidUntil = 0;
      cfg.detectedPersonCount = 0;
      cfg.selectedPersonIdx = 0;
      rt.vzoneStablePoseAnchor = null;
      rt.instabilityScore = 0;
      rt.lastDelta = null;
      rt.recoverUntil = 0;
      rt.lastCorrectionAt = 0;
      rt.lastPoseAt = 0;
      rt.targetAngles = null;
      rt.targetFov = null;
      rt.targetDist = null;
      rt.upperLostCount = 0;
      rt.lastStepAt = performance.now();
      if (rt.roiTracker) rt.roiTracker.reset();
      rt.roiWorldPoint = null;
      rt.roiLastFov = null;
      rt.roiStepCount = 0;
      rt.roiAnchorAngles = null;
      rt.poseCorrectionActive = false;
      rt.debugPose = null;
    },
    togglePoseDebug() {
      this.isPoseDebug = !this.isPoseDebug;
      if (!this.isPoseDebug) {
        this.clearPoseDebugOverlay();
      }
      this.needsUpdate = true;
    },
    projectWorldPointToCam2D(worldPoint, cam) {
      if (!worldPoint || !cam) return null;
      const proj = worldPoint.clone().project(cam);
      if (proj.z > 1) return null;
      const cx = (proj.x + 1) * 0.5;
      const cy = (1 - proj.y) * 0.5;
      if (cx < -0.15 || cx > 1.15 || cy < -0.15 || cy > 1.15) return null;
      return { cx, cy };
    },
    getAvoidCenterForPane(pane, wideCamSnapshot, now) {
      const rt = this.paneRuntime[pane];
      if (!rt || !wideCamSnapshot) return null;
      // 1. 手動で人物切替した直後は、直前の人物へ吸い戻されないよう一時的に回避
      if (rt.switchAvoidWorldPoint && now < rt.switchAvoidUntil) {
        const pt = this.projectWorldPointToCam2D(rt.switchAvoidWorldPoint, wideCamSnapshot);
        if (pt) return pt;
      }
      // 2. ダブルアングル左右別人物追従: 左を基準に右が左を避ける（ピンポン防止）
      if (this.doubleAngle && this.doubleAngleSeparatePersons) {
        const otherPane = pane === 'left' ? 'right' : 'left';
        const otherCfg = this.paneTrack[otherPane];
        const otherRt = this.paneRuntime[otherPane];
        const otherWorld = otherRt ? (otherRt.lockedPersonWorldPoint || otherRt.personWorldPoint) : null;
        if (otherCfg && otherCfg.enabled && otherWorld) {
          const shouldYieldToOther = pane === 'right' || (!rt.lockedPersonWorldPoint && !rt.personWorldPoint);
          if (shouldYieldToOther) {
            return this.projectWorldPointToCam2D(otherWorld, wideCamSnapshot);
          }
        }
      }
      return null;
    },
    getPreferredCenterForPane(pane, wideCamSnapshot, now) {
      const rt = this.paneRuntime[pane];
      if (!rt || !wideCamSnapshot || !rt.lockedPersonWorldPoint) return null;
      const isMultiContext = (now - rt.multiPersonSeenAt <= 3500) || (this.doubleAngle && this.doubleAngleSeparatePersons);
      if (!isMultiContext) return null;
      return this.projectWorldPointToCam2D(rt.lockedPersonWorldPoint, wideCamSnapshot);
    },
    getSideConstraintForPane(pane, wideCamSnapshot, now) {
      const rt = this.paneRuntime[pane];
      if (!rt || !wideCamSnapshot || !rt.lockedPersonSide || !rt.sideMidWorldPoint) return null;
      const isMultiContext = (now - rt.multiPersonSeenAt <= 4000) || (this.doubleAngle && this.doubleAngleSeparatePersons);
      if (!isMultiContext) return null;
      const mid2D = this.projectWorldPointToCam2D(rt.sideMidWorldPoint, wideCamSnapshot);
      if (!mid2D) return null;
      return { side: rt.lockedPersonSide, boundaryX: mid2D.cx };
    },
    computeFaceFrontality(candidate) {
      if (!candidate || !Array.isArray(candidate.landmarks) || candidate.landmarks.length < 3) return 0.75;
      const lm = candidate.landmarks;
      // ランドマーク形式: [eye0, eye1, nose, mouthCenter, mouth0, mouth1] (YuNet) または BlazeFace
      const e0 = lm[0];
      const e1 = lm[1];
      const nose = lm[2];
      if (!e0 || !e1 || !nose) return 0.75;
      const eyeDist = Math.hypot(e1.x - e0.x, e1.y - e0.y);
      if (!Number.isFinite(eyeDist) || eyeDist < 1e-4) return 0.75;
      const eyeMidX = (e0.x + e1.x) * 0.5;
      const eyeMidY = (e0.y + e1.y) * 0.5;
      // 左右の向き(Yaw): 鼻先が両目中点からどれだけズレているか
      const yawNorm = Math.abs(nose.x - eyeMidX) / eyeDist;
      const yawPenalty = Math.max(0, Math.min(0.65, (yawNorm - 0.06) * 1.45));
      // 上下の向き(Pitch): 目〜鼻 と 目〜口 の比率の崩れ
      let pitchPenalty = 0;
      const mouth = lm[3];
      if (mouth) {
        const eyeToMouth = mouth.y - eyeMidY;
        if (eyeToMouth > eyeDist * 0.35) {
          const noseRatio = (nose.y - eyeMidY) / eyeToMouth;
          pitchPenalty = Math.max(0, Math.min(0.35, Math.abs(noseRatio - 0.52) * 1.25));
        }
      }
      return Math.max(0.2, Math.min(1.0, 1.0 - yawPenalty - pitchPenalty));
    },
    getTrackWorldDirection(wp) {
      if (!wp || typeof wp.x !== 'number') return null;
      const len = Math.hypot(wp.x, wp.y, wp.z);
      if (!Number.isFinite(len) || len <= 1e-6) return null;
      return { x: wp.x / len, y: wp.y / len, z: wp.z / len };
    },
    isSamePersonTrackPos(a, b, maxAngleDeg = 12, maxDist2D = 0.10) {
      if (!a || !b) return { ok: false, score: Infinity };
      const da = this.getTrackWorldDirection(a.worldPoint);
      const db = this.getTrackWorldDirection(b.worldPoint);
      if (da && db) {
        const dot = Math.max(-1, Math.min(1, da.x * db.x + da.y * db.y + da.z * db.z));
        const angleDeg = (Math.acos(dot) * 180) / Math.PI;
        return { ok: angleDeg <= maxAngleDeg, score: angleDeg / maxAngleDeg };
      }
      const d = Math.hypot((a.cx || 0) - (b.cx || 0), (a.cy || 0) - (b.cy || 0));
      return { ok: d <= maxDist2D, score: d / maxDist2D };
    },
    updatePersonSimTracks(rt, candidates, scoredMap, currentCandIdx, now, sourceCam = null) {
      if (!rt) return null;
      if (!Array.isArray(rt.personSimTracks)) {
        rt.personSimTracks = [];
      }
      // 6秒以上観測のないトラックは破棄
      const activeTracks = rt.personSimTracks.filter(t => t && (now - t.lastSeenAt <= 6000));
      const usedTrackIdx = new Set();
      const alpha = 0.45;
      const candTracks = [];

      let currentCandTrack = null;
      for (let i = 0; i < candidates.length; i++) {
        const rawSim = scoredMap.get(i);
        if (rawSim == null) continue;
        const c = candidates[i];
        const cWorld = c.worldPoint || (sourceCam ? this.screenToSpherePoint(c.cx, c.cy, sourceCam) : null);
        const cPos = { cx: c.cx, cy: c.cy, worldPoint: cWorld };
        const frontalWeight = this.computeFaceFrontality(c);
        let effAlpha = alpha * frontalWeight;
        let bestTIdx = -1;
        let bestMatchScore = 1.0001;
        for (let t = 0; t < activeTracks.length; t++) {
          if (usedTrackIdx.has(t)) continue;
          const m = this.isSamePersonTrackPos(activeTracks[t], cPos, 12, 0.10);
          if (m.ok && m.score < bestMatchScore) {
            bestMatchScore = m.score;
            bestTIdx = t;
          }
        }
        let track;
        if (bestTIdx >= 0) {
          usedTrackIdx.add(bestTIdx);
          track = activeTracks[bestTIdx];
          // 非対称EMA: 正面寄りで従来より高い類似度が出た時は素早く引き上げ、低い時は慎重に下げる
          if (rawSim > track.emaSim && frontalWeight >= 0.55) {
            effAlpha = Math.max(effAlpha, 0.65);
          }
          track.cx = c.cx;
          track.cy = c.cy;
          if (cWorld) track.worldPoint = cWorld.clone ? cWorld.clone() : { x: cWorld.x, y: cWorld.y, z: cWorld.z };
          track.emaSim = effAlpha * rawSim + (1 - effAlpha) * track.emaSim;
          track.lastRawSim = rawSim;
          track.lastFrontality = frontalWeight;
          track.lastSeenAt = now;
          track.history.push(rawSim);
          if (track.history.length > 5) track.history.shift();
        } else {
          track = {
            cx: c.cx,
            cy: c.cy,
            worldPoint: cWorld ? (cWorld.clone ? cWorld.clone() : { x: cWorld.x, y: cWorld.y, z: cWorld.z }) : null,
            emaSim: rawSim,
            lastRawSim: rawSim,
            lastFrontality: frontalWeight,
            history: [rawSim],
            winStreak: 0,
            lastSeenAt: now
          };
          activeTracks.push(track);
          usedTrackIdx.add(activeTracks.length - 1);
        }
        candTracks.push({ cand: c, idx: i, track });
        if (i === currentCandIdx) {
          currentCandTrack = track;
        }
      }
      rt.personSimTracks = activeTracks;
      if (candTracks.length === 0) return null;

      let bestEntry = null;
      let secondBestEmaSim = -1;
      for (let i = 0; i < candTracks.length; i++) {
        const e = candTracks[i];
        if (!bestEntry || e.track.emaSim > bestEntry.track.emaSim) {
          if (bestEntry) secondBestEmaSim = bestEntry.track.emaSim;
          bestEntry = e;
        } else if (e.track.emaSim > secondBestEmaSim) {
          secondBestEmaSim = e.track.emaSim;
        }
      }

      const currentEmaSim = currentCandTrack ? currentCandTrack.emaSim : -1;
      const currentRawSim = currentCandTrack ? currentCandTrack.lastRawSim : -1;

      // winStreak 更新: 現在のターゲットより EMA で +0.04 以上優位が連続した回数を記録
      for (let i = 0; i < candTracks.length; i++) {
        const t = candTracks[i].track;
        if (bestEntry && t === bestEntry.track && bestEntry.track !== currentCandTrack && (currentEmaSim <= -1 || bestEntry.track.emaSim - currentEmaSim >= 0.04)) {
          t.winStreak = (t.winStreak || 0) + 1;
        } else {
          t.winStreak = 0;
        }
      }

      const emaScored = candTracks.map(e => ({
        cx: e.cand.cx,
        cy: e.cand.cy,
        worldPoint: e.track.worldPoint || null,
        sim: e.track.emaSim,
        rawSim: e.track.lastRawSim,
        frontality: e.track.lastFrontality
      }));

      return {
        bestCand: bestEntry ? bestEntry.cand : null,
        bestRawSim: bestEntry ? bestEntry.track.lastRawSim : -1,
        bestEmaSim: bestEntry ? bestEntry.track.emaSim : -1,
        bestFrontality: bestEntry && bestEntry.track.lastFrontality != null ? bestEntry.track.lastFrontality : 0.75,
        secondBestEmaSim,
        bestWinStreak: bestEntry ? (bestEntry.track.winStreak || 0) : 0,
        currentRawSim,
        currentEmaSim,
        emaScored
      };
    },
    async resolveByFaceEmbedding(pane, face, now, distFromLock, preferredCenter = null, embedCanvas = null, sourceCam = null) {
      const rt = this.paneRuntime[pane];
      const srcCanvas = embedCanvas || this.faceTrackCanvas;
      if (!rt || !face || !srcCanvas || !Array.isArray(rt.lockedFaceEmbeddings) || rt.lockedFaceEmbeddings.length === 0) {
        return null;
      }
      const isCastLockActive = this.lockedCastActorId !== null;
      const minEmbedInterval = isCastLockActive
        ? (rt.pendingCastLock ? 1500 : 2200)
        : ((rt.lockedPersonSide && rt.stableDetectStreak >= 2 && distFromLock <= 0.12) ? 3000 : 2000);
      if (now - rt.lastEmbedderAt < minEmbedInterval) return null;
      const cfg = this.paneTrack[pane];
      const isPoseMode = Boolean(cfg && cfg.targetType !== 'face' && cfg.targetType !== 'mouth');
      // バストアップ/上半身等のPoseモードの出演者照合は refreshLiveFaceThumbsFromYuNet 内で同一フレーム実行する（時刻ズレ防止）
      if (isPoseMode && isCastLockActive && pane === (this.selectedTrackPane || 'left')) {
        return null;
      }
      const useYuNetFaces = Boolean(
        isPoseMode &&
        Array.isArray(rt.lastYuNetFaces) &&
        rt.lastYuNetFaces.length >= 2 &&
        (now - (rt.lastYuNetFacesAt || 0) <= 3000)
      );
      const candidates = useYuNetFaces
        ? rt.lastYuNetFaces
        : (Array.isArray(face.candidates) ? face.candidates : []);
      if (candidates.length < 2 && distFromLock <= 0.14) return null;
      // 通常ロック時は安定状態ならスキップするが、出演者指定モード中はカット替わり・入れ替わり検知のため定期再照合する
      if (!isCastLockActive && !rt.pendingCastLock && rt.lockedPersonSide && rt.stableDetectStreak >= 3 && distFromLock <= 0.08) {
        return null;
      }

      rt.lastEmbedderAt = now;
      try {
        if (candidates.length >= 2) {
          const refPt = preferredCenter || { cx: face.cx, cy: face.cy };
          let currentCandIdx = 0;
          let minRefDist = Infinity;
          for (let i = 0; i < candidates.length; i++) {
            const d = Math.hypot(candidates[i].cx - refPt.cx, candidates[i].cy - refPt.cy);
            if (d < minRefDist) {
              minRefDist = d;
              currentCandIdx = i;
            }
          }

          let bestCand = null;
          let bestSim = -1;
          const pendingScores = [];
          const scoredMap = new Map();
          for (let i = 0; i < candidates.length; i++) {
            // 候補ごとのWASM推論の合間にメインスレッドを譲り、映像フレーム描画のカクつきを防ぐ
            if (i > 0) {
              await new Promise(resolve => setTimeout(resolve, 0));
              if (this._isDestroyed) return null;
            }
            const c = candidates[i];
            const emb = await extractFaceRecEmbedding(srcCanvas, c);
            if (!emb) continue;
            const sim = compareFaceRecEmbeddings(emb, rt.lockedFaceEmbeddings);
            if (sim == null) continue;
            scoredMap.set(i, sim);
            if (rt.pendingCastLock) {
              pendingScores.push({ idx: i, cx: Number(c.cx.toFixed(2)), cy: Number(c.cy.toFixed(2)), sim: Number(sim.toFixed(3)), isCur: i === currentCandIdx });
            }
            if (sim > bestSim) {
              bestSim = sim;
              bestCand = c;
            }
          }

          const temporal = this.updatePersonSimTracks(rt, candidates, scoredMap, currentCandIdx, now, sourceCam);
          if (isCastLockActive && temporal && temporal.emaScored.length > 0 && pane === (this.selectedTrackPane || 'left')) {
            this.updateLiveFaceThumbSimilarities(temporal.emaScored);
          }

          if (temporal && temporal.bestCand) {
            const isSameAsCurrent = Math.hypot(temporal.bestCand.cx - face.cx, temporal.bestCand.cy - face.cy) <= 0.08;
            const emaMargin = temporal.secondBestEmaSim > -1 ? (temporal.bestEmaSim - temporal.secondBestEmaSim) : temporal.bestEmaSim;
            const rawDiffFromCur = temporal.currentRawSim > -1 ? (temporal.bestRawSim - temporal.currentRawSim) : temporal.bestRawSim;

            // 高確信度ショートカット: 正面寄りかつ瞬間値で圧倒的な差（>= 40% かつ現ターゲット比 +18% 以上）があれば待たずに即切替
            if (!isSameAsCurrent && temporal.bestRawSim >= 0.40 && rawDiffFromCur >= 0.18 && temporal.bestFrontality >= 0.45) {
              if (temporal.bestEmaSim >= 0.32) {
                rt.pendingCastLock = false;
              }
              return { matchedCandidate: temporal.bestCand, sim: temporal.bestRawSim, fromCastLock: isCastLockActive };
            }

            // 出演者顔写真ロック直後・低類似度時の推移ベース再探索（EMA + 連続優位判定）
            if (rt.pendingCastLock || (isCastLockActive && temporal.currentEmaSim < 0.30)) {
              if (rt.pendingCastLock) {
                console.info(
                  '[Vr180Player][ArcFace][castLock] pending match:',
                  pendingScores,
                  `emaBest=${temporal.bestEmaSim.toFixed(3)} emaSecond=${temporal.secondBestEmaSim.toFixed(3)} margin=${emaMargin.toFixed(3)} streak=${temporal.bestWinStreak}`
                );
              }
              if (temporal.bestEmaSim >= 0.16 && (temporal.secondBestEmaSim <= -1 || emaMargin >= 0.03)) {
                if (temporal.bestEmaSim >= 0.32) {
                  rt.pendingCastLock = false;
                }
                if (!isSameAsCurrent && temporal.bestWinStreak >= 2) {
                  return { matchedCandidate: temporal.bestCand, sim: temporal.bestEmaSim, fromCastLock: true };
                }
                if (isSameAsCurrent) {
                  return { confirmed: true, sim: temporal.bestEmaSim };
                }
              } else if (
                !isSameAsCurrent &&
                temporal.currentEmaSim >= 0 &&
                temporal.currentEmaSim < 0.16 &&
                temporal.bestEmaSim >= 0.08 &&
                (temporal.secondBestEmaSim <= -1 || emaMargin >= 0.05) &&
                temporal.bestWinStreak >= 2
              ) {
                // 極端なアングル等で全体スコアが低い場合の救済切替（明確な相対差 +5% 以上が2回連続）
                return { matchedCandidate: temporal.bestCand, sim: temporal.bestEmaSim, fromCastLock: true };
              }
            }

            // ロック位置の人物が本人として安定一致している限り（ロストしていない限り）別候補へ切り替えない
            if (distFromLock <= 0.14 && temporal.currentEmaSim >= 0.34) {
              return { confirmed: true, sim: temporal.currentEmaSim };
            }
            if (temporal.bestEmaSim >= 0.38) {
              if (!isSameAsCurrent && temporal.currentEmaSim < 0.30 && temporal.bestEmaSim >= temporal.currentEmaSim + 0.08 && temporal.bestWinStreak >= 2) {
                return { matchedCandidate: temporal.bestCand, sim: temporal.bestEmaSim };
              }
              return { confirmed: true, sim: temporal.bestEmaSim };
            }
            if (temporal.bestEmaSim >= 0 && temporal.bestEmaSim < 0.24 && distFromLock > 0.14) {
              return { isMismatch: true, sim: temporal.bestEmaSim };
            }
          } else if (bestSim >= 0 && bestSim < 0.24 && distFromLock > 0.14) {
            return { isMismatch: true, sim: bestSim };
          }
        } else {
          const emb = await extractFaceRecEmbedding(srcCanvas, face);
          if (emb) {
            const sim = compareFaceRecEmbeddings(emb, rt.lockedFaceEmbeddings);
            if (sim != null && sim < 0.24 && distFromLock > 0.14) {
              return { isMismatch: true, sim };
            }
          }
        }
      } catch (err) {
        console.warn('[Vr180Player] face embedding match error:', err);
      }
      return null;
    },
    learnLockedFaceEmbedding(pane, face, now, distFromLock = 0, embedCanvas = null) {
      // 出演者指定モード中は宣材写真ベクトルを正解データとして純粋に保ち、誤学習・汚染や余計な推論負荷を防ぐ
      if (this.lockedCastActorId !== null) return;
      const rt = this.paneRuntime[pane];
      const srcCanvas = embedCanvas || this.faceTrackCanvas;
      if (!rt || !face || !srcCanvas) return;
      const refs = rt.lockedFaceEmbeddings;
      if (refs.length === 0 && this.selectedLiveFaceSide === null) return;
      if (refs.length > 0 && distFromLock > 0.10) return;
      if (refs.length >= 4 && now - rt.lastFaceSampleAt < 3000) return;
      if (refs.length > 0 && now - rt.lastFaceSampleAt < 1200) return;
      rt.lastFaceSampleAt = now;
      const isMultiActive = (now - rt.multiPersonSeenAt <= 3000) || (this.doubleAngle && this.doubleAngleSeparatePersons);
      extractFaceRecEmbedding(srcCanvas, face)
        .then(emb => {
          if (!emb || this._isDestroyed || this.lockedCastActorId !== null) return;
          const existing = rt.lockedFaceEmbeddings;
          if (existing.length === 0) {
            existing.push(emb);
            return;
          }
          const sim = compareFaceRecEmbeddings(emb, existing);
          const minLearnSim = isMultiActive ? 0.44 : 0.38;
          if (sim != null && sim >= minLearnSim && sim < 0.92) {
            // 先頭(index 0)の初期アンカーは絶対に破棄せず、2件目以降を差し替える
            if (existing.length >= 6) {
              existing.splice(1, 1);
            }
            existing.push(emb);
          }
        })
        .catch(() => {});
    },
    getOtherPersonCentersForPane(pane, wideCamSnapshot, now, preferredCenter) {
      const cfg = this.paneTrack[pane];
      const rt = this.paneRuntime[pane];
      if (!cfg || !rt || !wideCamSnapshot || (now - rt.multiPersonSeenAt > 3500)) return [];
      const persons = Array.isArray(rt.detectedPersons) ? rt.detectedPersons : [];
      if (persons.length < 2) return [];
      const list = [];
      for (let i = 0; i < persons.length; i++) {
        if (i === cfg.selectedPersonIdx) continue;
        const wp = persons[i] && persons[i].worldPoint;
        if (!wp) continue;
        const pt = this.projectWorldPointToCam2D(wp, wideCamSnapshot);
        if (!pt) continue;
        if (preferredCenter && Math.hypot(pt.cx - preferredCenter.cx, pt.cy - preferredCenter.cy) < 0.10) {
          continue;
        }
        list.push(pt);
      }
      return list;
    },
    filterDistinctPersonCandidates(candidates, face, targetType) {
      if (!Array.isArray(candidates) || candidates.length <= 1) {
        return Array.isArray(candidates) ? candidates : [];
      }
      // 主候補(現在追従中のfaceに最も近い候補)を基準とし、2人目以降の候補のみ最小信頼度を引き上げる
      let primaryIdx = 0;
      let minPrimaryDist = Infinity;
      for (let i = 0; i < candidates.length; i++) {
        const d = Math.hypot(candidates[i].cx - face.cx, candidates[i].cy - face.cy);
        if (d < minPrimaryDist) {
          minPrimaryDist = d;
          primaryIdx = i;
        }
      }
      const secondaryMinScore = (targetType === 'face' || targetType === 'mouth')
        ? 0.35
        : ((targetType === 'bust' || targetType === 'vzone' || targetType === 'torso') ? 0.30 : 0.35);

      const filtered = candidates.filter((c, idx) => {
        if (idx === primaryIdx) return true;
        const cMin = c.source === 'face' ? 0.35 : secondaryMinScore;
        return (typeof c.score === 'number' ? c.score : 0.5) >= cMin;
      });

      // 主候補を先頭、残りを信頼度降順で並べ、同一人物の重複・近接候補を統合除外する
      const primaryCand = candidates[primaryIdx];
      const ordered = [
        primaryCand,
        ...filtered.filter(c => c !== primaryCand).sort((a, b) => (b.score || 0) - (a.score || 0))
      ];
      const kept = [];
      const calcBoxOverlapMetrics = (a, b) => {
        const aw = Math.max(0.02, a.width || 0.1);
        const ah = Math.max(0.02, a.height || 0.1);
        const bw = Math.max(0.02, b.width || 0.1);
        const bh = Math.max(0.02, b.height || 0.1);
        const ax1 = a.cx - aw * 0.5;
        const ay1 = a.cy - ah * 0.5;
        const ax2 = a.cx + aw * 0.5;
        const ay2 = a.cy + ah * 0.5;
        const bx1 = b.cx - bw * 0.5;
        const by1 = b.cy - bh * 0.5;
        const bx2 = b.cx + bw * 0.5;
        const by2 = b.cy + bh * 0.5;
        const interW = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
        const interH = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
        const inter = interW * interH;
        if (inter <= 0) return { iou: 0, containment: 0 };
        const areaA = aw * ah;
        const areaB = bw * bh;
        return {
          iou: inter / (areaA + areaB - inter + 1e-6),
          containment: inter / (Math.min(areaA, areaB) + 1e-6)
        };
      };

      for (let i = 0; i < ordered.length; i++) {
        const cand = ordered[i];
        let isDup = false;
        for (let j = 0; j < kept.length; j++) {
          const prev = kept[j];
          const refW = Math.max(cand.width || 0.08, prev.width || 0.08, 0.08);
          const refH = Math.max(cand.height || 0.08, prev.height || 0.08, 0.08);
          const { iou, containment } = calcBoxOverlapMetrics(cand, prev);
          const dupIouThreshold = targetType === 'torso' ? 0.52 : 0.38;
          const dupCenterFactor = targetType === 'torso' ? 0.38 : 0.45;
          const closeSame = Math.abs(cand.cx - prev.cx) < refW * dupCenterFactor && Math.abs(cand.cy - prev.cy) < refH * dupCenterFactor;
          // 大きなバストアップ/上半身枠の内側に同じ人物の顔枠が内包されている場合も同一人物として除外する
          const isNestedSamePerson = containment >= 0.70 && Math.abs(cand.cx - prev.cx) < refW * 0.35;
          if (iou >= dupIouThreshold || closeSame || isNestedSamePerson) {
            isDup = true;
            break;
          }
        }
        if (!isDup) {
          kept.push(cand);
        }
      }
      return kept.sort((a, b) => a.cx - b.cx);
    },
    showPersonLockPreview(ev, src, label) {
      if (!ev || !ev.currentTarget || !src) return;
      const rect = ev.currentTarget.getBoundingClientRect();
      const previewW = 148;
      let left = rect.left + rect.width * 0.5 - previewW * 0.5;
      left = Math.max(8, Math.min(window.innerWidth - previewW - 8, left));
      const top = rect.bottom + (this.lockedCastActorId !== null ? 20 : 8);
      this.personLockPreview = { src, label: label || '', left, top };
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
    async selectLiveFaceTarget(opt) {
      if (!opt || !opt.candidate) return;
      const targetPane = opt.pane || this.selectedTrackPane || 'left';
      const rt = this.paneRuntime[targetPane];
      const cfg = this.paneTrack[targetPane];
      if (!rt || !cfg) return;

      const now = performance.now();
      const target = opt.candidate;
      const persons = Array.isArray(rt.detectedPersons) ? rt.detectedPersons : [];

      // 直前に追っていた人物を一時回避対象にセット（switchTrackedPerson と同等）
      rt.switchAvoidWorldPoint = rt.personWorldPoint ? rt.personWorldPoint.clone() : null;
      rt.switchAvoidUntil = now + 2600;

      // クリックした候補に最も近い detectedPersons のインデックスを特定
      let chosenIdx = -1;
      let minDist = Infinity;
      for (let i = 0; i < persons.length; i++) {
        const d = Math.hypot(persons[i].cx - target.cx, persons[i].cy - target.cy);
        if (d < minDist) {
          minDist = d;
          chosenIdx = i;
        }
      }
      if (chosenIdx >= 0) {
        cfg.selectedPersonIdx = chosenIdx;
      }

      this.lockedCastActorId = null;
      this.selectedLiveFaceSide = opt.side || 'custom';
      rt.lockedPersonSide = opt.side || null;
      rt.lastCenter = { cx: target.cx, cy: target.cy };
      rt.personWorldPoint = target.worldPoint ? target.worldPoint.clone() : null;
      rt.lockedPersonWorldPoint = target.worldPoint ? target.worldPoint.clone() : null;
      rt.lockedFaceEmbeddings = [];
      rt.lastEmbedderAt = 0;
      rt.lastFaceSampleAt = 0;
      rt.lockLostAt = 0;
      rt.lastOnnxWorldPoint = null;
      rt.vzoneStablePoseAnchor = null;
      rt.poseSpikeCount = 0;
      if (rt.roiTracker) rt.roiTracker.reset();
      rt.roiWorldPoint = null;

      // 3D球面座標から即座に選択した人物方向へカメラ目標を向ける
      if (target.worldPoint) {
        const { cam, ctrl } = this.getFaceTrackCameraAndControls(targetPane);
        if (cam && ctrl) {
          const orbitRadius = Math.max(10, cam.position.distanceTo(ctrl.target));
          const desiredDir = target.worldPoint.clone().normalize().negate();
          const sph = new THREE.Spherical().setFromVector3(desiredDir.multiplyScalar(orbitRadius));
          rt.targetAngles = {
            theta: sph.theta,
            phi: Math.max(0.15, Math.min(Math.PI - 0.15, sph.phi))
          };
          rt.lastStepAt = now;
        }
      }

      this.liveFaceThumbs = this.liveFaceThumbs.map(it => Object.assign({}, it, {
        isLocked: it === opt,
        isCastMatched: false
      }));
      this.needsUpdate = true;

      // クリックした顔の特徴ベクトルを ArcFace/MobileFaceNet で抽出してロック（高解像度 faceEmbedCanvas 優先）
      const embedSrc = (this.faceEmbedCanvas && this.faceEmbedCanvas.width > (this.faceTrackCanvas ? this.faceTrackCanvas.width : 0))
        ? this.faceEmbedCanvas
        : this.faceTrackCanvas;
      if (embedSrc) {
        try {
          const emb = await extractFaceRecEmbedding(embedSrc, target);
          if (emb && this.selectedLiveFaceSide === (opt.side || 'custom')) {
            rt.lockedFaceEmbeddings = [emb];
            rt.lastEmbedderAt = 0;
          }
        } catch (e) {
          // ignore
        }
      }
    },
    loadCrossOriginImage(src) {
      return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      });
    },
    async lockTargetByCastActor(castActor) {
      if (!castActor || !castActor.id) return;
      if (this.lockedCastActorId === castActor.id) {
        this.clearPersonFaceLock();
        return;
      }
      const targetPane = this.selectedTrackPane || 'left';
      const rt = this.paneRuntime[targetPane];
      if (!rt) return;

      this.castLockLoading = true;
      this.lockedCastActorId = castActor.id;
      this.selectedLiveFaceSide = null;
      try {
        // キャッシュ済みなら 0ms で利用。集合写真による誤照合を防ぐため face_image_url（なければ image_url）を単一基準に使う
        let refEmbeddings = getCachedActorFaceEmbeddings(castActor.id);
        if (!refEmbeddings || refEmbeddings.length === 0) {
          const primaryUrl = castActor.face_image_url || castActor.image_url;
          refEmbeddings = [];
          if (primaryUrl) {
            const img = await this.loadCrossOriginImage(this.formatCastImageURL(primaryUrl, '400,fit'));
            if (img) {
              const emb = await extractFaceRecEmbeddingFromImage(img);
              if (emb) refEmbeddings.push(emb);
            }
          }
          if (refEmbeddings.length > 0) {
            setCachedActorFaceEmbeddings(castActor.id, refEmbeddings);
          }
        }
        if (!refEmbeddings || refEmbeddings.length === 0) {
          console.warn('[Vr180Player][ArcFace][castLock] failed to extract embeddings for:', castActor.name);
          this.lockedCastActorId = null;
          return;
        }
        rt.lockedFaceEmbeddings = [...refEmbeddings];
        rt.personSimTracks = [];
        rt.lockedPersonSide = null;
        rt.lockedPersonWorldPoint = null;
        rt.switchAvoidWorldPoint = null;
        rt.switchAvoidUntil = 0;
        rt.pendingCastLock = true;
        rt.lastEmbedderAt = 0;
        rt.lastFaceSampleAt = 0;
        if (rt.roiTracker) rt.roiTracker.reset();
        rt.roiWorldPoint = null;

        // 既に複数人検出されている場合は、その場で全候補と ArcFace 比較して最高類似度人物へ即切り替え（高解像度 faceEmbedCanvas 優先）
        const persons = Array.isArray(rt.detectedPersons) ? rt.detectedPersons : [];
        const lockSrcCanvas = (this.faceEmbedCanvas && this.faceEmbedCanvas.width > (this.faceTrackCanvas ? this.faceTrackCanvas.width : 0))
          ? this.faceEmbedCanvas
          : this.faceTrackCanvas;
        if (persons.length >= 2 && lockSrcCanvas) {
          let bestIdx = -1;
          let bestSim = -1;
          let secondBestSim = -1;
          const scoreLog = [];
          const scoredPersons = [];
          for (let i = 0; i < persons.length; i++) {
            const p = persons[i];
            const pEmb = await extractFaceRecEmbedding(lockSrcCanvas, p);
            const sim = pEmb ? compareFaceRecEmbeddings(pEmb, refEmbeddings) : null;
            scoreLog.push({ idx: i, sim: sim != null ? Number(sim.toFixed(3)) : null });
            scoredPersons.push({ cx: p.cx, cy: p.cy, sim });
            if (sim != null) {
              if (sim > bestSim) {
                secondBestSim = bestSim;
                bestSim = sim;
                bestIdx = i;
              } else if (sim > secondBestSim) {
                secondBestSim = sim;
              }
            }
          }
          this.updateLiveFaceThumbSimilarities(scoredPersons);
          const margin = secondBestSim > -1 ? (bestSim - secondBestSim) : bestSim;
          console.info(`[Vr180Player][ArcFace][castLock] "${castActor.name}" (refs=${refEmbeddings.length}) best=${bestSim.toFixed(3)} second=${secondBestSim.toFixed(3)} margin=${margin.toFixed(3)} scores:`, scoreLog);
          // 実測ログに基づき、絶対値だけでなく次点との相対マージン(+0.03)で明確に優位な人物へ切り替える
          if (bestIdx >= 0 && bestSim >= 0.16 && (secondBestSim <= -1 || margin >= 0.03)) {
            const chosen = persons[bestIdx];
            const now = performance.now();
            // 高確信度(>= 0.32)のときだけ再サーチを終了し、低い間はより鮮明なフレームで自動再探索を継続
            rt.pendingCastLock = bestSim < 0.32;
            rt.switchAvoidWorldPoint = rt.personWorldPoint ? rt.personWorldPoint.clone() : null;
            rt.switchAvoidUntil = now + 2600;
            this.paneTrack[targetPane].selectedPersonIdx = bestIdx;
            // 出演者指定モード中は左右位置を固定せず、画面のどこへ移動しても顔一致で追従できるようにする
            rt.lockedPersonSide = null;
            rt.lastCenter = { cx: chosen.cx, cy: chosen.cy };
            rt.personWorldPoint = chosen.worldPoint ? chosen.worldPoint.clone() : null;
            rt.lockedPersonWorldPoint = chosen.worldPoint ? chosen.worldPoint.clone() : null;
            if (chosen.worldPoint) {
              const { cam, ctrl } = this.getFaceTrackCameraAndControls(targetPane);
              if (cam && ctrl) {
                const orbitRadius = Math.max(10, cam.position.distanceTo(ctrl.target));
                const desiredDir = chosen.worldPoint.clone().normalize().negate();
                const sph = new THREE.Spherical().setFromVector3(desiredDir.multiplyScalar(orbitRadius));
                rt.targetAngles = {
                  theta: sph.theta,
                  phi: Math.max(0.15, Math.min(Math.PI - 0.15, sph.phi))
                };
                rt.lastStepAt = now;
              }
            }
            // 参照ベクトルは宣材写真のみに保ち、初回マッチングでの誤混入・汚染を防止する
            this.liveFaceThumbs = this.liveFaceThumbs.map((it, idx) => Object.assign({}, it, {
              isLocked: idx === bestIdx,
              isCastMatched: idx === bestIdx,
              similarity: scoredPersons[idx] ? scoredPersons[idx].sim : it.similarity
            }));
          }
        }
        this.needsUpdate = true;
      } catch (e) {
        console.warn('[Vr180Player][ArcFace][castLock] error:', e);
        this.lockedCastActorId = null;
      } finally {
        this.castLockLoading = false;
      }
    },
    formatLiveFacePreviewLabel(opt) {
      if (this.lockedCastActorId !== null) {
        const status = opt.isCastMatched ? '一致' : '候補';
        if (opt.similarity != null) {
          const emaPct = Math.round(opt.similarity * 100);
          const rawPct = opt.rawSimilarity != null ? Math.round(opt.rawSimilarity * 100) : null;
          const frontPct = opt.frontality != null ? Math.round(opt.frontality * 100) : null;
          if (rawPct != null && frontPct != null) {
            return `${status} ${emaPct}% (瞬${rawPct}/正${frontPct})`;
          }
          if (rawPct != null) {
            return `${status} ${emaPct}% (瞬${rawPct}%)`;
          }
          return `${status} ${emaPct}%`;
        }
        return `${status} --%`;
      }
      const status = opt.isLocked ? '追従中' : '候補';
      if (opt.candidate && opt.candidate.score != null) {
        return `${status} (検${Math.round(opt.candidate.score * 100)}%)`;
      }
      return status;
    },
    findPreviousThumbSimilarity(candidate) {
      if (this.lockedCastActorId === null || !candidate || !Array.isArray(this.liveFaceThumbs)) return null;
      let bestItem = null;
      let bestScore = 1.0001;
      for (let i = 0; i < this.liveFaceThumbs.length; i++) {
        const it = this.liveFaceThumbs[i];
        if (!it || !it.candidate || it.similarity == null) continue;
        const m = this.isSamePersonTrackPos(it.candidate, candidate, 12, 0.10);
        if (m.ok && m.score < bestScore) {
          bestScore = m.score;
          bestItem = it;
        }
      }
      return bestItem;
    },
    updateLiveFaceThumbSimilarities(scoredList) {
      if (!Array.isArray(this.liveFaceThumbs) || this.liveFaceThumbs.length === 0 || !Array.isArray(scoredList)) return;
      this.liveFaceThumbs = this.liveFaceThumbs.map(it => {
        if (!it || !it.candidate) return it;
        let matched = null;
        let bestScore = 1.0001;
        for (let i = 0; i < scoredList.length; i++) {
          const s = scoredList[i];
          if (!s || s.sim == null) continue;
          const m = this.isSamePersonTrackPos(s, it.candidate, 12, 0.10);
          if (m.ok && m.score < bestScore) {
            bestScore = m.score;
            matched = s;
          }
        }
        return Object.assign({}, it, {
          similarity: matched != null ? matched.sim : it.similarity,
          rawSimilarity: matched != null ? (matched.rawSim != null ? matched.rawSim : matched.sim) : it.rawSimilarity,
          frontality: matched != null ? (matched.frontality != null ? matched.frontality : it.frontality) : it.frontality
        });
      });
    },
    clearPersonFaceLock() {
      this.lockedCastActorId = null;
      this.selectedLiveFaceSide = null;
      ['left', 'right'].forEach(p => {
        const rt = this.paneRuntime[p];
        if (!rt) return;
        rt.lockedFaceEmbeddings = [];
        rt.personSimTracks = [];
        rt.lockedPersonSide = null;
        rt.pendingCastLock = false;
      });
      this.liveFaceThumbs = this.liveFaceThumbs.map(it => Object.assign({}, it, {
        isLocked: false,
        isCastMatched: false,
        similarity: null,
        rawSimilarity: null
      }));
    },
    getPoseHeadAnchor(face) {
      if (!face) return null;
      const lm = face.landmarks;
      // MediaPipe Pose 33点ランドマークがある場合は nose(0) を頭部基準にする（体中心との上下ズレ防止）
      if (Array.isArray(lm) && lm.length >= 11 && lm[0] && typeof lm[0].x === 'number' && typeof lm[0].y === 'number') {
        return { cx: lm[0].x, cy: lm[0].y };
      }
      return { cx: face.cx, cy: face.cy };
    },
    async refreshLiveFaceThumbsFromYuNet(pane, sourceCam, activeFace) {
      const srcCanvas = (this.faceEmbedCanvas && this.faceEmbedCanvas.width > (this.faceTrackCanvas ? this.faceTrackCanvas.width : 0))
        ? this.faceEmbedCanvas
        : this.faceTrackCanvas;
      if (!srcCanvas || !sourceCam) return;
      try {
        const dets = await detectFacesWithYuNet(srcCanvas, 0.45, 0.35);
        if (!Array.isArray(dets) || dets.length < 2) {
          this.liveFaceThumbs = [];
          return;
        }
        const cw = srcCanvas.width;
        const ch = srcCanvas.height;
        if (!cw || !ch) return;

        const mapped = dets
          .map(d => {
            const b = d.boundingBox;
            const cx = (b.originX + b.width * 0.5) / cw;
            const cy = (b.originY + b.height * 0.5) / ch;
            const score = (d.categories && d.categories[0] && d.categories[0].score) || 0.5;
            return {
              cx,
              cy,
              width: b.width / cw,
              height: b.height / ch,
              score,
              source: 'face',
              landmarks: d.keypoints || null,
              worldPoint: this.screenToSpherePoint(cx, cy, sourceCam)
            };
          })
          .sort((a, b) => a.cx - b.cx);

        const headAnchor = this.getPoseHeadAnchor(activeFace);
        let bestIdx = 0;
        let minDist = Infinity;
        if (headAnchor) {
          for (let i = 0; i < mapped.length; i++) {
            const dx = mapped[i].cx - headAnchor.cx;
            const dy = (mapped[i].cy - headAnchor.cy) * 0.7;
            const d = Math.hypot(dx, dy);
            if (d < minDist) {
              minDist = d;
              bestIdx = i;
            }
          }
        }

        const thumbs = [];
        for (let i = 0; i < mapped.length; i++) {
          const c = mapped[i];
          const url = cropCandidateThumbnail(srcCanvas, c, 160);
          if (!url) continue;
          const side = i === 0 ? 'left' : (i === mapped.length - 1 ? 'right' : null);
          const prevSim = this.findPreviousThumbSimilarity(c);
          thumbs.push({
            dataUrl: url,
            candidate: c,
            pane,
            side,
            isLocked: i === bestIdx,
            isCastMatched: this.lockedCastActorId !== null && i === bestIdx,
            similarity: prevSim ? prevSim.similarity : null,
            rawSimilarity: prevSim ? prevSim.rawSimilarity : null,
            frontality: prevSim ? prevSim.frontality : this.computeFaceFrontality(c)
          });
        }
        if (thumbs.length >= 2) {
          this.liveFaceThumbs = thumbs;
          const rt = this.paneRuntime[pane];
          const cfg = this.paneTrack[pane];
          if (rt && cfg) {
            rt.detectedPersons = mapped;
            rt.lastYuNetFaces = mapped;
            rt.lastYuNetFacesAt = performance.now();
            cfg.detectedPersonCount = mapped.length;

            // Poseモード出演者ロック中は、YuNet検出直後の同一フレーム(srcCanvas)・同一座標でArcFace照合し時刻ズレを完全に防ぐ
            if (
              this.lockedCastActorId !== null &&
              Array.isArray(rt.lockedFaceEmbeddings) &&
              rt.lockedFaceEmbeddings.length > 0 &&
              pane === (this.selectedTrackPane || 'left')
            ) {
              const nowMatch = performance.now();
              const scoredMap = new Map();
              for (let i = 0; i < mapped.length; i++) {
                if (i > 0) {
                  await new Promise(resolve => setTimeout(resolve, 0));
                  if (this._isDestroyed) return;
                }
                const emb = await extractFaceRecEmbedding(srcCanvas, mapped[i]);
                if (!emb) continue;
                const sim = compareFaceRecEmbeddings(emb, rt.lockedFaceEmbeddings);
                if (sim != null) scoredMap.set(i, sim);
              }
              const temporal = this.updatePersonSimTracks(rt, mapped, scoredMap, bestIdx, nowMatch);
              if (temporal && temporal.emaScored.length > 0) {
                this.updateLiveFaceThumbSimilarities(temporal.emaScored);
              }
              if (temporal && temporal.bestCand && headAnchor) {
                const mc = temporal.bestCand;
                const chosenIdx = mapped.indexOf(mc);
                const isSameAsCurrent = chosenIdx === bestIdx || Math.hypot(mc.cx - headAnchor.cx, (mc.cy - headAnchor.cy) * 0.75) <= 0.14;
                const emaMargin = temporal.secondBestEmaSim > -1 ? (temporal.bestEmaSim - temporal.secondBestEmaSim) : temporal.bestEmaSim;
                const rawDiffFromCur = temporal.currentRawSim > -1 ? (temporal.bestRawSim - temporal.currentRawSim) : temporal.bestRawSim;
                const shouldFastSwitch = !isSameAsCurrent && (
                  (temporal.bestRawSim >= 0.40 && rawDiffFromCur >= 0.18 && temporal.bestFrontality >= 0.45) ||
                  (temporal.currentEmaSim >= 0 && temporal.currentEmaSim < 0.16 && temporal.bestEmaSim >= 0.25 && emaMargin >= 0.12)
                );
                // 本人類似度が 35% 以上で安定している間は通常切替を発火させず、別人物への誤ジャンプを防ぐ
                const shouldNormalSwitch = !isSameAsCurrent && temporal.currentEmaSim < 0.35 && temporal.bestWinStreak >= 2 && (
                  (temporal.bestEmaSim >= 0.16 && (temporal.secondBestEmaSim <= -1 || emaMargin >= 0.03)) ||
                  (temporal.currentEmaSim >= 0 && temporal.currentEmaSim < 0.16 && temporal.bestEmaSim >= 0.08 && (temporal.secondBestEmaSim <= -1 || emaMargin >= 0.05))
                );
                if (shouldFastSwitch || shouldNormalSwitch) {
                  if (temporal.bestEmaSim >= 0.32) {
                    rt.pendingCastLock = false;
                  }
                  if (chosenIdx >= 0) {
                    cfg.selectedPersonIdx = chosenIdx;
                  }
                  // 誤人物のONNX/ROIキャッシュを破棄し、旧人物への引き戻しを防止する
                  rt.switchAvoidWorldPoint = rt.personWorldPoint ? rt.personWorldPoint.clone() : null;
                  rt.switchAvoidUntil = nowMatch + 2600;
                  rt.lastOnnxVzoneBox = null;
                  rt.lastOnnxVzoneBoxAt = 0;
                  rt.lastOnnxBustBox = null;
                  rt.lastOnnxBustBoxAt = 0;
                  if (rt.roiTracker) rt.roiTracker.reset();
                  rt.roiWorldPoint = null;
                  rt.lockedPersonSide = null;
                  rt.lockLostAt = 0;
                  rt.lastCenter = { cx: mc.cx, cy: mc.cy };
                  if (mc.worldPoint) {
                    rt.personWorldPoint = mc.worldPoint.clone();
                    rt.lockedPersonWorldPoint = mc.worldPoint.clone();
                    const { cam, ctrl } = this.getFaceTrackCameraAndControls(pane);
                    if (cam && ctrl) {
                      const orbitRadius = Math.max(10, cam.position.distanceTo(ctrl.target));
                      const desiredDir = mc.worldPoint.clone().normalize().negate();
                      const sph = new THREE.Spherical().setFromVector3(desiredDir.multiplyScalar(orbitRadius));
                      rt.targetAngles = {
                        theta: sph.theta,
                        phi: Math.max(0.15, Math.min(Math.PI - 0.15, sph.phi))
                      };
                      rt.lastStepAt = nowMatch;
                    }
                  }
                  this.liveFaceThumbs = this.liveFaceThumbs.map((it, idx) => Object.assign({}, it, {
                    isLocked: idx === chosenIdx,
                    isCastMatched: idx === chosenIdx
                  }));
                }
              }
            }
          }
        }
      } catch (e) {
        // ignore
      }
    },
    updateDetectedPersonsForPane(pane, face, sourceCam, now) {
      const cfg = this.paneTrack[pane];
      const rt = this.paneRuntime[pane];
      if (!cfg || !rt || !face || !sourceCam) return;
      const curWorld = this.screenToSpherePoint(face.cx, face.cy, sourceCam);
      if (curWorld) {
        rt.personWorldPoint = curWorld;
      }
      if (!Array.isArray(face.candidates) || face.candidates.length === 0) return;

      // バストアップ・上半身・全身等のPose系モードでも、低頻度(1800ms)でYuNetから全顔サムネイルを補完する
      const isPoseMode = cfg.targetType !== 'face' && cfg.targetType !== 'mouth';
      if (isPoseMode && this.faceTrackCanvas && pane === (this.selectedTrackPane || 'left') && (now - this.lastFaceThumbAt >= 1800)) {
        this.lastFaceThumbAt = now;
        this.refreshLiveFaceThumbsFromYuNet(pane, sourceCam, face);
      }

      const distinctCandidates = this.filterDistinctPersonCandidates(face.candidates, face, cfg.targetType);
      const list = distinctCandidates.map(c => ({
        cx: c.cx,
        cy: c.cy,
        width: c.width,
        height: c.height,
        score: c.score,
        source: c.source || cfg.targetType,
        landmarks: c.landmarks || null,
        worldPoint: this.screenToSpherePoint(c.cx, c.cy, sourceCam)
      }));

      if (list.length >= 2) {
        rt.multiPersonConfirmCount += 1;
        const alreadyMulti = (rt.multiPersonSeenAt > 0 && now - rt.multiPersonSeenAt <= 1800) || cfg.detectedPersonCount >= 2;
        if (!alreadyMulti && rt.multiPersonConfirmCount < 3) {
          return;
        }
        rt.detectedPersons = list;
        rt.multiPersonSeenAt = now;
        cfg.detectedPersonCount = list.length;
        let bestIdx = 0;
        let minDist = Infinity;
        for (let i = 0; i < list.length; i++) {
          const d = Math.hypot(list[i].cx - face.cx, list[i].cy - face.cy);
          if (d < minDist) {
            minDist = d;
            bestIdx = i;
          }
        }
        cfg.selectedPersonIdx = bestIdx;
        if (!rt.lockedPersonSide && this.lockedCastActorId === null) {
          rt.lockedPersonSide = bestIdx === 0 ? 'left' : (bestIdx === list.length - 1 ? 'right' : null);
        }
        const midX = (list[0].cx + list[list.length - 1].cx) * 0.5;
        const midY = (list[0].cy + list[list.length - 1].cy) * 0.5;
        const midWorld = this.screenToSpherePoint(midX, midY, sourceCam);
        if (midWorld) {
          rt.sideMidWorldPoint = midWorld;
        }
        // 方法A: 複数人検出時に顔サムネイルを低頻度(1800ms)で生成し、メインスレッド負荷を抑える
        if (!isPoseMode && this.faceTrackCanvas && pane === (this.selectedTrackPane || 'left') && (now - this.lastFaceThumbAt >= 1800)) {
          this.lastFaceThumbAt = now;
          const thumbSrc = (this.faceEmbedCanvas && this.faceEmbedCanvas.width > this.faceTrackCanvas.width)
            ? this.faceEmbedCanvas
            : this.faceTrackCanvas;
          const thumbs = [];
          for (let i = 0; i < list.length; i++) {
            const c = list[i];
            const url = cropCandidateThumbnail(thumbSrc, c, 160);
            if (!url) continue;
            const side = i === 0 ? 'left' : (i === list.length - 1 ? 'right' : null);
            const prevSim = this.findPreviousThumbSimilarity(c);
            thumbs.push({
              dataUrl: url,
              candidate: c,
              pane,
              side,
              isLocked: i === bestIdx,
              isCastMatched: this.lockedCastActorId !== null && i === bestIdx,
              similarity: prevSim ? prevSim.similarity : null,
              rawSimilarity: prevSim ? prevSim.rawSimilarity : null
            });
          }
          if (thumbs.length >= 2) {
            this.liveFaceThumbs = thumbs;
          }
        }
      } else {
        rt.multiPersonConfirmCount = 0;
        if (now - rt.multiPersonSeenAt > 1800) {
          if (!isPoseMode && pane === (this.selectedTrackPane || 'left') && this.liveFaceThumbs.length > 0) {
            this.liveFaceThumbs = [];
          }
          if (!isPoseMode) {
            rt.detectedPersons = list;
            cfg.detectedPersonCount = list.length;
            cfg.selectedPersonIdx = 0;
            rt.lockedPersonSide = null;
            rt.sideMidWorldPoint = null;
          }
        }
      }
    },
    switchTrackedPerson(pane = null) {
      const targetPane = pane || this.selectedTrackPane;
      const cfg = this.paneTrack[targetPane];
      const rt = this.paneRuntime[targetPane];
      if (!cfg || !rt || !cfg.enabled) return;
      const persons = Array.isArray(rt.detectedPersons) ? rt.detectedPersons : [];
      if (persons.length < 2) return;

      const now = performance.now();
      const nextIdx = (cfg.selectedPersonIdx + 1) % persons.length;
      const nextPerson = persons[nextIdx];
      if (!nextPerson) return;

      // 直前に追っていた人物を一時回避対象にセット
      rt.switchAvoidWorldPoint = rt.personWorldPoint ? rt.personWorldPoint.clone() : null;
      rt.switchAvoidUntil = now + 2200;

      cfg.selectedPersonIdx = nextIdx;
      rt.lockedPersonSide = nextIdx === 0 ? 'left' : (nextIdx === persons.length - 1 ? 'right' : null);
      rt.lastCenter = { cx: nextPerson.cx, cy: nextPerson.cy };
      rt.personWorldPoint = nextPerson.worldPoint ? nextPerson.worldPoint.clone() : null;
      rt.lockedPersonWorldPoint = nextPerson.worldPoint ? nextPerson.worldPoint.clone() : null;
      rt.lockedFaceEmbeddings = [];
      rt.lastEmbedderAt = 0;
      rt.lastFaceSampleAt = 0;
      rt.lockLostAt = 0;
      rt.lastOnnxWorldPoint = null;
      rt.vzoneStablePoseAnchor = null;
      rt.poseSpikeCount = 0;
      if (rt.roiTracker) rt.roiTracker.reset();
      rt.roiWorldPoint = null;

      // 3D球面座標から即座に次の人物方向へカメラ目標を向ける
      if (nextPerson.worldPoint) {
        const { cam, ctrl } = this.getFaceTrackCameraAndControls(targetPane);
        if (cam && ctrl) {
          const orbitRadius = Math.max(10, cam.position.distanceTo(ctrl.target));
          const desiredDir = nextPerson.worldPoint.clone().normalize().negate();
          const sph = new THREE.Spherical().setFromVector3(desiredDir.multiplyScalar(orbitRadius));
          rt.targetAngles = {
            theta: sph.theta,
            phi: Math.max(0.15, Math.min(Math.PI - 0.15, sph.phi))
          };
        }
      }
      this.needsUpdate = true;
      this.handleMouseMove();
    },
    clearPoseDebugOverlay() {
      const c = this.$refs.debugOverlayCanvas;
      if (!c) return;
      const ctx = c.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, c.width, c.height);
    },
    updateDebugPoseFromBox(pane, box, sourceCam, modeLabel, avoidCenter = null) {
      const rt = this.paneRuntime[pane];
      if (!rt || !box || !sourceCam) return;
      const now = performance.now();
      const mapCorners = (cx, cy, w, h) => {
        const hw = (w || 0) * 0.5;
        const hh = (h || 0) * 0.5;
        if (hw <= 0.01 || hh <= 0.01) return null;
        return [
          this.screenToSpherePoint(Math.max(0, cx - hw), Math.max(0, cy - hh), sourceCam),
          this.screenToSpherePoint(Math.min(1, cx + hw), Math.max(0, cy - hh), sourceCam),
          this.screenToSpherePoint(Math.min(1, cx + hw), Math.min(1, cy + hh), sourceCam),
          this.screenToSpherePoint(Math.max(0, cx - hw), Math.min(1, cy + hh), sourceCam)
        ];
      };
      const mapLandmarks = (lms) => {
        if (!Array.isArray(lms)) return null;
        return lms.map(lm => {
          if (!lm || (lm.visibility ?? 0) < 0.20) return null;
          const pt = this.screenToSpherePoint(lm.x, lm.y, sourceCam);
          return pt ? { pt, vis: lm.visibility ?? 1 } : null;
        });
      };

      const targetCenter = this.screenToSpherePoint(box.cx, box.cy, sourceCam);
      const targetCorners = mapCorners(box.cx, box.cy, box.width, box.height);

      let points = rt.debugPose ? rt.debugPose.points : null;
      let landmarksAt = rt.debugPose ? rt.debugPose.landmarksAt : 0;
      if (Array.isArray(box.landmarks)) {
        points = mapLandmarks(box.landmarks);
        landmarksAt = now;
      }

      let candidateOverlays = rt.debugPose && modeLabel === 'roi' ? rt.debugPose.candidates : [];
      if (Array.isArray(box.candidates) && box.candidates.length > 0) {
        let bestMatchIdx = 0;
        let minMatchDist = Infinity;
        for (let i = 0; i < box.candidates.length; i++) {
          const d = Math.hypot(box.candidates[i].cx - box.cx, box.candidates[i].cy - box.cy);
          if (d < minMatchDist) {
            minMatchDist = d;
            bestMatchIdx = i;
          }
        }
        candidateOverlays = box.candidates.map((c, idx) => ({
          index: idx + 1,
          isSelected: idx === bestMatchIdx && minMatchDist <= 0.12,
          score: typeof c.score === 'number' ? c.score : 0,
          center: this.screenToSpherePoint(c.cx, c.cy, sourceCam),
          corners: mapCorners(c.cx, c.cy, c.width, c.height),
          points: mapLandmarks(c.landmarks)
        }));
      }

      const avoidWorldPoint = avoidCenter
        ? this.screenToSpherePoint(avoidCenter.cx, avoidCenter.cy, sourceCam)
        : null;

      rt.debugPose = {
        points,
        landmarksAt,
        targetCenter,
        targetCorners,
        candidates: candidateOverlays,
        avoidWorldPoint,
        mode: modeLabel,
        updatedAt: now
      };
    },
    drawPoseDebugForViewport(ctx, pane, cam, vpX, vpW, vpH) {
      const cfg = this.paneTrack[pane];
      const rt = this.paneRuntime[pane];
      if (!cfg || !rt || (!cfg.enabled && !this.isPoseDebug) || !rt.debugPose || !cam) return;
      cam.updateMatrixWorld(true);
      const dbg = rt.debugPose;
      const now = performance.now();
      if (now - dbg.updatedAt > 2500) return;

      const projectPt = (worldPt) => {
        if (!worldPt) return null;
        const p = worldPt.clone().project(cam);
        if (p.z > 1) return null;
        return {
          x: vpX + (p.x + 1) * 0.5 * vpW,
          y: (1 - p.y) * 0.5 * vpH
        };
      };

      const drawSkeleton = (pts, isStale, isSecondary) => {
        if (!Array.isArray(pts)) return;
        const projPts = pts.map(item => (item ? projectPt(item.pt) : null));
        ctx.lineWidth = isSecondary ? 1.4 : 2;
        if (isSecondary) ctx.setLineDash([3, 3]);
        for (let i = 0; i < POSE_DEBUG_CONNECTIONS.length; i++) {
          const [a, b] = POSE_DEBUG_CONNECTIONS[i];
          const pa = projPts[a];
          const pb = projPts[b];
          if (!pa || !pb) continue;
          if (isSecondary) {
            ctx.strokeStyle = isStale ? 'rgba(251, 146, 60, 0.25)' : 'rgba(251, 146, 60, 0.58)';
          } else if (a >= 23 || b >= 23) {
            ctx.strokeStyle = isStale ? 'rgba(74, 222, 128, 0.35)' : 'rgba(74, 222, 128, 0.85)';
          } else if (a <= 10 && b <= 10) {
            ctx.strokeStyle = isStale ? 'rgba(250, 204, 21, 0.35)' : 'rgba(250, 204, 21, 0.85)';
          } else {
            ctx.strokeStyle = isStale ? 'rgba(56, 189, 248, 0.35)' : 'rgba(56, 189, 248, 0.88)';
          }
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
          ctx.stroke();
        }
        ctx.setLineDash([]);

        if (!isSecondary) {
          const majorIdx = new Set([0, 11, 12, 23, 24, 25, 26]);
          for (let k = 0; k < projPts.length; k++) {
            const p = projPts[k];
            if (!p) continue;
            const isMajor = majorIdx.has(k);
            ctx.fillStyle = isMajor
              ? (isStale ? 'rgba(248, 113, 113, 0.5)' : '#f43f5e')
              : (isStale ? 'rgba(226, 232, 240, 0.4)' : '#f8fafc');
            ctx.beginPath();
            ctx.arc(p.x, p.y, isMajor ? 4 : 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(vpX, 0, vpW, vpH);
      ctx.clip();

      // 1. 骨格ライン（非選択候補 → 選択中主骨格 の順に描画）
      const isStale = (now - dbg.landmarksAt) > 900;
      const candidates = Array.isArray(dbg.candidates) ? dbg.candidates : [];
      if (now - dbg.landmarksAt <= 2500) {
        candidates.forEach(c => {
          if (!c.isSelected && Array.isArray(c.points)) {
            drawSkeleton(c.points, isStale, true);
          }
        });
        if (Array.isArray(dbg.points)) {
          drawSkeleton(dbg.points, isStale, false);
        }
      }

      // 2. 全候補人物の認識枠と状態ラベルを描画
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (!Array.isArray(c.corners) || c.corners.length !== 4) continue;
        const cPts = c.corners.map(projectPt);
        if (!cPts.every(Boolean)) continue;

        ctx.strokeStyle = c.isSelected
          ? (dbg.mode === 'roi' ? '#f59e0b' : '#22d3ee')
          : 'rgba(251, 146, 60, 0.85)';
        ctx.lineWidth = c.isSelected ? 2.2 : 1.5;
        ctx.setLineDash(c.isSelected ? [] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(cPts[0].x, cPts[0].y);
        ctx.lineTo(cPts[1].x, cPts[1].y);
        ctx.lineTo(cPts[2].x, cPts[2].y);
        ctx.lineTo(cPts[3].x, cPts[3].y);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);

        const label = `P${c.index}${c.isSelected ? ' ★採用' : ''} (${c.score.toFixed(2)})`;
        ctx.font = 'bold 11px sans-serif';
        const tw = ctx.measureText(label).width;
        const lx = Math.max(vpX + 4, Math.min(vpX + vpW - tw - 12, cPts[0].x));
        const ly = Math.max(18, cPts[0].y - 6);
        ctx.fillStyle = c.isSelected ? 'rgba(8, 47, 73, 0.86)' : 'rgba(67, 20, 7, 0.82)';
        ctx.fillRect(lx - 3, ly - 12, tw + 8, 15);
        ctx.fillStyle = c.isSelected ? '#67e8f9' : '#fdba74';
        ctx.fillText(label, lx + 1, ly - 1);
      }

      // 3. 採用ターゲット矩形枠と中心十字マーカー描画
      if (Array.isArray(dbg.targetCorners) && dbg.targetCorners.length === 4) {
        const cPts = dbg.targetCorners.map(projectPt);
        if (cPts.every(Boolean)) {
          ctx.strokeStyle = dbg.mode === 'roi' ? '#f59e0b' : '#e879f9';
          ctx.lineWidth = 1.8;
          ctx.setLineDash([5, 3]);
          ctx.beginPath();
          ctx.moveTo(cPts[0].x, cPts[0].y);
          ctx.lineTo(cPts[1].x, cPts[1].y);
          ctx.lineTo(cPts[2].x, cPts[2].y);
          ctx.lineTo(cPts[3].x, cPts[3].y);
          ctx.closePath();
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      const centerPt = projectPt(dbg.targetCenter);
      if (centerPt) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(centerPt.x - 8, centerPt.y);
        ctx.lineTo(centerPt.x + 8, centerPt.y);
        ctx.moveTo(centerPt.x, centerPt.y - 8);
        ctx.lineTo(centerPt.x, centerPt.y + 8);
        ctx.stroke();
      }

      // 4. 回避ターゲット (他ペイン追従中/手動切替直後の避けるべき位置) を表示
      const avoidPt = projectPt(dbg.avoidWorldPoint);
      if (avoidPt) {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(avoidPt.x, avoidPt.y, 11, 0, Math.PI * 2);
        ctx.moveTo(avoidPt.x - 7, avoidPt.y - 7);
        ctx.lineTo(avoidPt.x + 7, avoidPt.y + 7);
        ctx.moveTo(avoidPt.x + 7, avoidPt.y - 7);
        ctx.lineTo(avoidPt.x - 7, avoidPt.y + 7);
        ctx.stroke();
        ctx.font = 'bold 10px sans-serif';
        ctx.fillStyle = 'rgba(127, 29, 29, 0.88)';
        ctx.fillRect(avoidPt.x + 12, avoidPt.y - 8, 38, 14);
        ctx.fillStyle = '#fecaca';
        ctx.fillText('AVOID', avoidPt.x + 15, avoidPt.y + 2);
      }

      // 5. デバッグサマリステータス
      const paneLabel = pane === 'right' ? 'R' : 'L';
      const candCount = candidates.length > 0 ? candidates.length : (cfg.detected ? 1 : 0);
      const faceLockCount = Array.isArray(rt.lockedFaceEmbeddings) ? rt.lockedFaceEmbeddings.length : 0;
      const sideTag = rt.lockedPersonSide === 'left' ? '左' : (rt.lockedPersonSide === 'right' ? '右' : '');
      const lockDetail = [sideTag, faceLockCount > 0 ? `顔:${faceLockCount}` : ''].filter(Boolean).join('/');
      const lockBadge = rt.lockedPersonWorldPoint ? (lockDetail ? ` LOCK(${lockDetail})` : ' LOCK') : '';
      const statusText = `[${paneLabel}] 検出:${candCount}人 | mode:${dbg.mode || '-'} | 選択:P${(cfg.selectedPersonIdx || 0) + 1}${lockBadge}`;
      ctx.font = 'bold 11px sans-serif';
      const stW = ctx.measureText(statusText).width;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fillRect(vpX + 10, vpH - 26, stW + 12, 18);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(statusText, vpX + 16, vpH - 13);

      ctx.restore();
    },
    drawPoseDebugOverlay(w, h, leftW, rightX, rightW) {
      if (!this.isPoseDebug) return;
      const canvas = this.$refs.debugOverlayCanvas;
      if (!canvas) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);

      if (this.doubleAngle && this.vr.cameraRight) {
        this.drawPoseDebugForViewport(ctx, 'left', this.vr.camera, 0, leftW, h);
        this.drawPoseDebugForViewport(ctx, 'right', this.vr.cameraRight, rightX, rightW, h);
      } else {
        this.drawPoseDebugForViewport(ctx, 'left', this.vr.camera, 0, w, h);
      }
    },
    /**
     * カメラが大きく動いたときの現在角度取得用ヘルパー
     */
    getCurrentCameraSpherical(pane = null) {
      const { cam, ctrl } = this.getFaceTrackCameraAndControls(pane || this.selectedTrackPane);
      if (!cam || !ctrl) return null;
      const offset = new THREE.Vector3().subVectors(cam.position, ctrl.target);
      const sph = new THREE.Spherical().setFromVector3(offset);
      return { theta: sph.theta, phi: sph.phi };
    },
    /**
     * カメラの上向き／下向き角度と被写体位置（正面 vs 下側寝姿勢）に応じた実効バスト縦位置オフセットを算出する
     * - 被写体が正面 (phi >= 78°): 上向き最大 15% / 水平 基準値 / 下向き最大 50% (逆立ち時は反転)
     * - 被写体が下側で寝ている (phi < 78° または横向き寝): 下向き固定拡大を抑え、胴体投影比・横向き度に応じた寝姿勢補正を適用
     */
    getEffectiveBustOffset(pane = null, isInverted = false, poseMeta = null) {
      const base = Math.max(0.15, Math.min(0.55, Number(this.bustVerticalOffset) || 0.45));
      if (!this.bustAutoOffset) return base;
      const cur = this.getCurrentCameraSpherical(pane);
      if (!cur) return base;

      // 1. 正面姿勢向けロジック (phi = 90° が水平)
      const pitchRad = cur.phi - Math.PI * 0.5;
      const rawPitchNorm = Math.max(-1, Math.min(1, pitchRad / 0.55));
      const pitchNorm = isInverted ? -rawPitchNorm : rawPitchNorm;
      let frontOffset = base;
      if (pitchNorm >= 0) {
        frontOffset = Math.max(0.15, base - (base - 0.15) * pitchNorm);
      } else {
        const targetDown = Math.min(0.55, Math.max(0.50, base + 0.05));
        frontOffset = Math.min(0.55, base + (targetDown - base) * (-pitchNorm));
      }

      // 2. 下側・寝姿勢判定 (カメラが水平より約12°以上下向き、または胴体が横向き)
      const isHorizontalLying = !!(poseMeta && poseMeta.isHorizontalLying);
      const forwardLean = (poseMeta && typeof poseMeta.forwardLean === 'number')
        ? Math.max(0, Math.min(1, poseMeta.forwardLean))
        : 0;
      const phiDeg = (cur.phi * 180) / Math.PI;
      let belowBlend = isHorizontalLying
        ? 1
        : Math.max(0, Math.min(1, (78 - phiDeg) / 12)); // 78°->0, 66°->1 で滑らかに切替
      // 前かがみ姿勢時は寝姿勢の上め補正を抑え、下方向への補正を優先する
      if (!isHorizontalLying && forwardLean > 0) {
        belowBlend *= (1 - forwardLean * 0.85);
      }
      const cupMultiplier = (poseMeta && typeof poseMeta.cupMultiplier === 'number')
        ? poseMeta.cupMultiplier
        : getForwardLeanCupMultiplier(this.resolvedActorCupSize);
      const leanBoost = forwardLean * 0.08 * cupMultiplier;
      if (belowBlend <= 0) {
        return Math.min(0.55, frontOffset + leanBoost);
      }

      // 寝姿勢ロジック: 横向き寝は基準値維持、仰向け/うつ伏せで奥行き圧縮されているほど上め(基準の76%〜100%)に補正
      let lyingOffset = base;
      if (!isHorizontalLying) {
        const torsoRatio = (poseMeta && typeof poseMeta.torsoToShoulderRatio === 'number')
          ? poseMeta.torsoToShoulderRatio
          : 1.3;
        const comp = Math.max(0, Math.min(1, (1.35 - torsoRatio) / 0.75));
        const minLying = Math.max(0.28, base * 0.76);
        lyingOffset = base - (base - minLying) * comp;
      }

      const blended = frontOffset * (1 - belowBlend) + lyingOffset * belowBlend;
      return Math.max(0.15, Math.min(0.55, blended + leanBoost * (1 - belowBlend)));
    },
    /**
     * 基準角度からカメラが大きく動いたか判定する（rad）
     */
    hasCameraMovedSignificantly(refAngles, thresholdRad = 0.28, pane = null) {
      if (!refAngles) return false;
      const cur = this.getCurrentCameraSpherical(pane);
      if (!cur) return false;
      let dT = cur.theta - refAngles.theta;
      while (dT > Math.PI) dT -= Math.PI * 2;
      while (dT < -Math.PI) dT += Math.PI * 2;
      const dP = cur.phi - refAngles.phi;
      return Math.hypot(dT, dP) >= thresholdRad;
    },
    /**
     * まだ自動ズームアウト（視野を広げる余地）が可能かどうかを判定する
     */
    canZoomOutMore(pane = null) {
      if (!this.faceTrackAutoZoom) return false;
      const targetPane = (pane === 'left' || pane === 'right') ? pane : this.selectedTrackPane;
      const { cam, ctrl } = this.getFaceTrackCameraAndControls(targetPane);
      if (!cam || !ctrl) return false;
      const fovRoom = cam.fov < (Number(this.maxFov) || 100) - 2;
      const maxD = Math.max(100, Number(this.tuningMaxDist) || 1200);
      const curDist = cam.position.distanceTo(ctrl.target);
      const distRoom = this.isDistortionCorrected && curDist < maxD - 20;
      return fovRoom || distRoom;
    },
    /**
     * 胸・Vゾーンを再検出するためにズームアウト目標を設定する
     */
    requestZoomOutForRedetect(pane = null) {
      if (this.faceTrackHoldOnLost) return;
      const targetPane = (pane === 'left' || pane === 'right') ? pane : this.selectedTrackPane;
      const cfg = this.paneTrack[targetPane];
      const rt = this.paneRuntime[targetPane];
      const { cam } = this.getFaceTrackCameraAndControls(targetPane);
      if (!cfg || !rt || !cam) return;
      cfg.bustMode = 'recover';
      const maxD = Math.max(100, Number(this.tuningMaxDist) || 1200);
      if (this.isDistortionCorrected) {
        rt.targetDist = maxD;
      }
      rt.targetFov = Math.min(this.maxFov, Math.max(cam.fov + 15, 85));
      this.needsUpdate = true;
    },
    /**
     * カメラが大きく動いてロストした際のみ一時的にズームアウトし、骨格を再検出して補正する
     */
    triggerBustZoomOutRecovery(pane = null) {
      if (this.faceTrackHoldOnLost) return false;
      const targetPane = pane || this.selectedTrackPane;
      const cfg = this.paneTrack[targetPane];
      const rt = this.paneRuntime[targetPane];
      const now = performance.now();
      // 頻繁なズームイン・ズームアウトを防ぐためクールダウン（4秒）を設ける
      if (now - rt.lastCorrectionAt < 4000) {
        return false;
      }
      const { cam } = this.getFaceTrackCameraAndControls(targetPane);
      if (rt.roiTracker) rt.roiTracker.reset();
      rt.roiWorldPoint = null;
      rt.roiLastFov = null;
      rt.roiStepCount = 0;
      rt.poseMissCount = 0;
      rt.poseSpikeCount = 0;
      rt.poseRecoverCount = 0;
      rt.stableDetectStreak = 0;
      rt.onnxMissCount = 0;
      rt.onnxUnavailable = false;
      rt.vzoneStablePoseAnchor = null;
      rt.instabilityScore = 0;
      rt.lastDelta = null;
      cfg.bustMode = 'recover';
      rt.poseCorrectionActive = true;
      cfg.detected = false;
      rt.targetAngles = null;
      rt.lastCenter = null;
      rt.smoothHeight = null;
      rt.zoomTriggerCount = 0;
      rt.lastCorrectionAt = now;
      const recoverFov = Math.min(this.maxFov, Math.max(this.correctedFov, 72));
      if (!cam || cam.fov < recoverFov - 3) {
        rt.targetFov = recoverFov;
        rt.recoverUntil = now + 750;
      } else {
        rt.recoverUntil = now + 200;
      }
      this.needsUpdate = true;
      return true;
    },
    /**
     * 検出画像上の正規化座標 (cx, cy) を 3D 球体スクリーン(半径1000)上のワールド座標へ逆投影する
     */
    screenToSpherePoint(cx, cy, snapshotCam) {
      if (!snapshotCam) return null;
      const ndcX = cx * 2 - 1;
      const ndcY = -(cy * 2 - 1);
      const worldPt = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(snapshotCam);
      const origin = snapshotCam.position.clone();
      const dir = worldPt.sub(origin).normalize();

      const R = 1000;
      const b = 2 * origin.dot(dir);
      const c = origin.lengthSq() - R * R;
      const disc = b * b - 4 * c;
      if (disc < 0) return null;
      const sqrtD = Math.sqrt(disc);
      let t = (-b + sqrtD) * 0.5;
      if (t <= 0) t = (-b - sqrtD) * 0.5;
      if (t <= 0) return null;

      return origin.addScaledVector(dir, t);
    },
    /**
     * 検出画像上の正規化座標 (cx, cy) を 3D 球体スクリーン(半径1000)へ厳密に逆投影し、
     * 視野角やカメラ距離に依存しない正確なカメラ球面座標 (theta, phi) を算出する
     */
    screenToTargetSpherical(cx, cy, snapshotCam, orbitRadius) {
      const hitPoint = this.screenToSpherePoint(cx, cy, snapshotCam);
      if (!hitPoint) return null;
      const desiredCamPos = hitPoint.normalize().multiplyScalar(-Math.max(10, orbitRadius));
      const sph = new THREE.Spherical().setFromVector3(desiredCamPos);
      sph.phi = Math.max(0.15, Math.min(Math.PI - 0.15, sph.phi));
      return { theta: sph.theta, phi: sph.phi };
    },
    /**
     * 広角検出カメラ上の矩形を、現在の実カメラ画面の正規化矩形へ変換する（ROI 初期化用）
     */
    projectWideBoxToRealCamera(wideBox, detectCam, realCam) {
      if (!wideBox || !detectCam || !realCam) return null;
      const mapPoint = (u, v) => {
        const hit = this.screenToSpherePoint(u, v, detectCam);
        if (!hit) return null;
        const proj = hit.project(realCam);
        if (proj.z > 1) return null;
        return { x: (proj.x + 1) * 0.5, y: (1 - proj.y) * 0.5 };
      };
      const center = mapPoint(wideBox.cx, wideBox.cy);
      const tl = mapPoint(Math.max(0, wideBox.cx - wideBox.width * 0.5), Math.max(0, wideBox.cy - wideBox.height * 0.5));
      const br = mapPoint(Math.min(1, wideBox.cx + wideBox.width * 0.5), Math.min(1, wideBox.cy + wideBox.height * 0.5));
      if (!center || !tl || !br) return null;
      if (center.x < 0.08 || center.x > 0.92 || center.y < 0.08 || center.y > 0.92) return null;
      const w = Math.abs(br.x - tl.x);
      const h = Math.abs(br.y - tl.y);
      if (w < 0.08 || h < 0.08 || w > 0.78 || h > 0.78) return null;
      return { cx: center.x, cy: center.y, width: w, height: h };
    },
    /**
     * 前回 ROI の 3D 球面位置を現在の実カメラへ再投影し、カメラ移動・ズームを補償した予測 ROI を算出する
     */
    predictRoiBoxOnRealCamera(realCam, pane = 'left') {
      const rt = this.paneRuntime[pane];
      if (!rt || !rt.roiWorldPoint || !rt.roiTracker || !rt.roiTracker.roi || !realCam) return null;
      const proj = rt.roiWorldPoint.clone().project(realCam);
      if (proj.z > 1) return null;
      const cx = (proj.x + 1) * 0.5;
      const cy = (1 - proj.y) * 0.5;
      if (cx < 0.04 || cx > 0.96 || cy < 0.04 || cy > 0.96) return null;

      let scale = 1.0;
      if (rt.roiLastFov && realCam.fov > 0) {
        const prevTan = Math.tan((Math.max(5, rt.roiLastFov) * Math.PI) / 360);
        const curTan = Math.tan((Math.max(5, realCam.fov) * Math.PI) / 360);
        if (curTan > 1e-4) {
          scale = Math.max(0.75, Math.min(1.35, prevTan / curTan));
        }
      }
      return {
        cx,
        cy,
        width: Math.max(0.08, Math.min(0.75, rt.roiTracker.roi.width * scale)),
        height: Math.max(0.08, Math.min(0.75, rt.roiTracker.roi.height * scale))
      };
    },
    captureRealViewportToRoiCanvas(srcX, srcW, srcH, pane = 'left') {
      const vrCanvas = this.$refs.vrCanvas;
      const rt = this.paneRuntime[pane];
      if (!vrCanvas || !rt || srcW <= 0 || srcH <= 0) return false;
      const outW = 160;
      const outH = Math.max(90, Math.min(160, Math.round((outW * srcH) / srcW)));
      if (!rt.roiCanvas) {
        rt.roiCanvas = document.createElement('canvas');
        rt.roiCtx = rt.roiCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (rt.roiCanvas.width !== outW || rt.roiCanvas.height !== outH) {
        rt.roiCanvas.width = outW;
        rt.roiCanvas.height = outH;
      }
      if (!rt.roiCtx) return false;
      try {
        rt.roiCtx.drawImage(vrCanvas, srcX, 0, srcW, srcH, 0, 0, outW, outH);
        return true;
      } catch (e) {
        return false;
      }
    },
    getFaceTrackCameraAndControls(pane = null) {
      const targetPane = pane || this.selectedTrackPane;
      if (this.doubleAngle && targetPane === 'right' && this.vr.cameraRight && this.vr.controlsRight) {
        return { cam: this.vr.cameraRight, ctrl: this.vr.controlsRight };
      }
      return { cam: this.vr.camera, ctrl: this.vr.controls };
    },
    pickNextTrackingPane(now) {
      if (this.faceTrackBusy) return null;
      if (!this.isAnyPaneTracking) {
        if (!this.isPoseDebug) return null;
        const p = this.doubleAngle ? this.selectedTrackPane : 'left';
        const rt = this.paneRuntime[p];
        if (!rt || now - rt.lastDetectAt < 180) return null;
        return p;
      }
      const candidates = this.activeTrackPanes;
      let chosen = null;
      let oldestAt = Infinity;
      for (let i = 0; i < candidates.length; i++) {
        const p = candidates[i];
        const cfg = this.paneTrack[p];
        const rt = this.paneRuntime[p];
        if (!cfg.enabled) continue;
        const userInterval = Math.max(100, Math.min(1500, Number(this.faceTrackIntervalMs) || 250));
        const isStablyLocked = rt.stableDetectStreak >= 3 && cfg.bustMode !== 'recover' && !rt.initialSearchPending;
        const detectInterval = isStablyLocked
          ? Math.max(userInterval, Math.round(userInterval * (rt.isRecentering ? 1.25 : 1.8)))
          : userInterval;
        if (now < rt.pauseUntil || now - rt.lastDetectAt < detectInterval) continue;
        // ONNX 優先モードの待機ウィンドウ中は WebGL 検出パスの無駄な再描画・GPU読み戻しを完全にスキップ
        if (this.aiUseOnnx && !rt.onnxUnavailable) {
          const adaptiveOnnxInterval = Math.max(140, Math.round(detectInterval * 0.9));
          if (now - rt.lastOnnxAt < adaptiveOnnxInterval) {
            if (cfg.targetType === 'bust' || cfg.targetType === 'vzone') {
              const usePoseForTarget = cfg.targetType === 'vzone' ? this.vzoneUsePose : this.bustUsePose;
              if (cfg.bustMode === 'onnx' || !usePoseForTarget) continue;
            } else if (cfg.targetType === 'torso') {
              const hasRecentOnnx = Boolean(
                (rt.lastOnnxVzoneBox && (now - rt.lastOnnxVzoneBoxAt <= 800)) ||
                (rt.lastOnnxBustBox && (now - rt.lastOnnxBustBoxAt <= 800))
              );
              if (hasRecentOnnx) continue;
            }
          }
        }
        const { cam } = this.getFaceTrackCameraAndControls(p);
        if (cfg.bustMode === 'recover') {
          const targetFov = typeof rt.targetFov === 'number' ? rt.targetFov : 75;
          if (cam && now < rt.recoverUntil && cam.fov < targetFov - 4) {
            continue;
          }
        }
        if (rt.lastDetectAt < oldestAt) {
          oldestAt = rt.lastDetectAt;
          chosen = p;
        }
      }
      return chosen;
    },
    /**
     * 広角(FOV 85°以上)の検出パスを本描画前に一時描画し、縮小キャンバスへ退避する
     */
    captureWideFovForDetection(w, h) {
      const now = performance.now();
      const targetPane = this.pickNextTrackingPane(now);
      if (!targetPane) return null;
      const vrCanvas = this.$refs.vrCanvas;
      const detectCam = this.vr.detectCamera;
      if (!vrCanvas || !detectCam || w <= 0 || h <= 0) return null;

      const { cam, ctrl } = this.getFaceTrackCameraAndControls(targetPane);
      if (!cam || !ctrl) return null;

      const cfg = this.paneTrack[targetPane];
      const rt = this.paneRuntime[targetPane];
      const embedVerifyInterval = (rt && rt.lockedFaceEmbeddings.length >= 4 && rt.lockedPersonSide && rt.stableDetectStreak >= 2) ? 1400 : 320;
      const isPoseMode = Boolean(cfg && cfg.targetType !== 'face' && cfg.targetType !== 'mouth');
      const needThumbHighRes = Boolean(
        isPoseMode && targetPane === (this.selectedTrackPane || 'left') && (now - this.lastFaceThumbAt >= 1600)
      );
      const needHighResEmbed = Boolean(
        cfg && cfg.enabled && rt &&
        (needThumbHighRes ||
         (now - rt.lastEmbedderAt >= embedVerifyInterval && ((now - rt.multiPersonSeenAt <= 3500) || (this.doubleAngle && this.doubleAngleSeparatePersons))) ||
         (this.lockedCastActorId === null && rt.lockedFaceEmbeddings.length < 4 && now - rt.lastFaceSampleAt >= 500))
      );
      const detW = Math.min(320, w);
      const detH = Math.min(240, h);
      // 広角85°のバストアップ/上半身モードでは顔画素が小さいため、照合・サムネイル更新時のみ960x720で描画
      const hiResW = isPoseMode ? 960 : 640;
      const hiResH = isPoseMode ? 720 : 480;
      const renderW = needHighResEmbed ? Math.min(hiResW, w) : detW;
      const renderH = needHighResEmbed ? Math.min(hiResH, h) : detH;
      // 顔・口追従時は顔が大きく鮮明に映るよう過剰な広角化(85°)を避け、骨格系のみ85°広角パスを使う
      const minDetectFov = (cfg && (cfg.targetType === 'face' || cfg.targetType === 'mouth')) ? 62 : 85;
      const detectFov = Math.max(cam.fov, minDetectFov);
      const detectAspect = detW / detH;

      detectCam.position.copy(cam.position);
      detectCam.quaternion.copy(cam.quaternion);
      detectCam.fov = detectFov;
      detectCam.aspect = detectAspect;
      detectCam.updateProjectionMatrix();
      detectCam.updateMatrixWorld(true);

      this.vr.renderer.setScissorTest(true);
      this.vr.renderer.setViewport(0, 0, renderW, renderH);
      this.vr.renderer.setScissor(0, 0, renderW, renderH);
      this.vr.renderer.render(this.vr.scene, detectCam);
      this.vr.renderer.setScissorTest(false);

      if (!this.faceTrackCanvas) {
        this.faceTrackCanvas = document.createElement('canvas');
        this.faceTrackCtx = this.faceTrackCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (this.faceTrackCanvas.width !== detW || this.faceTrackCanvas.height !== detH) {
        this.faceTrackCanvas.width = detW;
        this.faceTrackCanvas.height = detH;
      }
      if (!this.faceTrackCtx) return null;

      let hasHighResFrame = false;
      try {
        if (needHighResEmbed && renderW > detW && renderH > detH) {
          if (!this.faceEmbedCanvas) {
            this.faceEmbedCanvas = document.createElement('canvas');
            this.faceEmbedCtx = this.faceEmbedCanvas.getContext('2d', { willReadFrequently: true });
          }
          if (this.faceEmbedCanvas.width !== renderW || this.faceEmbedCanvas.height !== renderH) {
            this.faceEmbedCanvas.width = renderW;
            this.faceEmbedCanvas.height = renderH;
          }
          if (this.faceEmbedCtx) {
            this.faceEmbedCtx.drawImage(vrCanvas, 0, h - renderH, renderW, renderH, 0, 0, renderW, renderH);
            this.faceTrackCtx.drawImage(this.faceEmbedCanvas, 0, 0, renderW, renderH, 0, 0, detW, detH);
            hasHighResFrame = true;
          } else {
            this.faceTrackCtx.drawImage(vrCanvas, 0, h - renderH, renderW, renderH, 0, 0, detW, detH);
          }
        } else {
          this.faceTrackCtx.drawImage(vrCanvas, 0, h - renderH, renderW, renderH, 0, 0, detW, detH);
        }
      } catch (e) {
        return null;
      }

      const wideCamSnapshot = detectCam.clone();
      wideCamSnapshot.updateMatrixWorld(true);
      const orbitRadius = cam.position.distanceTo(ctrl.target);

      return { now, pane: targetPane, wideCamSnapshot, orbitRadius, hasHighResFrame };
    },
    runFaceOrBustDetection(captureCtx, realSrcX, realSrcW, realSrcH) {
      if (!captureCtx) return;
      const { now, pane, wideCamSnapshot, orbitRadius, hasHighResFrame } = captureCtx;
      const cfg = this.paneTrack[pane];
      const rt = this.paneRuntime[pane];
      if (!cfg || !rt || (!cfg.enabled && !this.isPoseDebug)) return;

      // 本描画直後の実カメラ（最新 aspect/matrix）をスナップショットし、ROI を使用するモード時のみ 160x120 キャンバスへ取得
      const requestedType = cfg.targetType;
      const debugOnly = !cfg.enabled;
      const roiRefreshDue = cfg.bustMode === 'roi' || !rt.roiLastInitAt || (now - rt.roiLastInitAt >= 700);
      // ONNX モードで正常動作中は不要な ROI フレーム読み戻しをスキップし、GPU→CPU 転送負荷を削減
      const onnxActiveWithoutRoi = this.aiUseOnnx && !rt.onnxUnavailable && cfg.bustMode === 'onnx';
      const needsRoiCapture = !debugOnly && !onnxActiveWithoutRoi && requestedType !== 'face' && requestedType !== 'mouth' && roiRefreshDue;
      const { cam: realCam } = this.getFaceTrackCameraAndControls(pane);
      const realCamSnapshot = (needsRoiCapture && realCam) ? realCam.clone() : null;
      if (realCamSnapshot) realCamSnapshot.updateMatrixWorld(true);
      const hasRealRoiFrame = needsRoiCapture ? this.captureRealViewportToRoiCanvas(realSrcX, realSrcW, realSrcH, pane) : false;
      if (hasRealRoiFrame) {
        rt.roiLastInitAt = now;
      }

      this.faceTrackBusy = true;
      rt.lastDetectAt = now;

      // 初期未検出による一時的な上半身→全身探索から数秒後に元のターゲットへ戻る
      if (cfg.enabled && (requestedType === 'upper' || requestedType === 'body') && rt.pendingRestoreTargetType) {
        const elapsedTotal = now - (rt.pendingRestoreAt || now);
        const elapsedAfterDetected = rt.pendingRestoreStageDetectedAt ? (now - rt.pendingRestoreStageDetectedAt) : 0;
        const waitAfterDetect = requestedType === 'upper' ? 2000 : 2500;
        const maxWait = requestedType === 'upper' ? 3000 : 3500;
        if ((rt.pendingRestoreStageDetectedAt && elapsedAfterDetected >= waitAfterDetect) || elapsedTotal >= maxWait) {
          const restoreType = rt.pendingRestoreTargetType;
          const currentStage = rt.fallbackStage;
          rt.pendingRestoreTargetType = null;
          rt.pendingRestoreAt = 0;
          rt.pendingRestoreStageDetectedAt = 0;
          rt.smoothHeight = null;
          rt.lastCenter = null;
          rt.zoomTriggerCount = 0;
          rt.poseMissCount = 0;
          rt.onnxMissCount = 0;
          cfg.targetType = restoreType;
          cfg.targetRatio = this.getDefaultRatioForType(restoreType, pane);
          // 第1段階(上半身)からの復帰時は、まだ見つからなければ第2段階(全身)へ進めるよう待機を有効にする
          if (currentStage === 1) {
            this.armInitialBodyFallback(pane, 1);
          } else {
            rt.fallbackStage = 0;
            rt.initialSearchPending = false;
            rt.initialMissCount = 0;
          }
          this.faceTrackBusy = false;
          this.needsUpdate = true;
          return;
        }
      }

      let lastAvoidCenter = null;
      let lastPreferredCenter = null;
      let lastSideConstraint = null;
      let lastOtherCenters = [];
      const runDetection = async () => {
        if (debugOnly) {
          const debugPoseRes = await detectBodyByPose(this.faceTrackCanvas, rt.lastCenter);
          if (debugPoseRes && this.isPoseDebug) {
            this.updateDebugPoseFromBox(pane, debugPoseRes, wideCamSnapshot, 'debug');
            this.needsUpdate = true;
          }
          return null;
        }
        const avoidCenter = this.getAvoidCenterForPane(pane, wideCamSnapshot, now);
        const preferredCenter = this.getPreferredCenterForPane(pane, wideCamSnapshot, now);
        const sideConstraint = this.getSideConstraintForPane(pane, wideCamSnapshot, now);
        lastAvoidCenter = avoidCenter;
        lastPreferredCenter = preferredCenter;
        lastSideConstraint = sideConstraint;
        lastOtherCenters = this.getOtherPersonCentersForPane(pane, wideCamSnapshot, now, preferredCenter);
        if (requestedType === 'face' || requestedType === 'mouth') {
          let res = requestedType === 'mouth'
            ? await detectBestMouth(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint)
            : await detectBestFace(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint);
          // 背面補正ON時: 顔（正面）が見つからない後頭部シーンでは骨格ランドマークから頭部位置を推定して追従を維持
          if (!res && requestedType === 'face' && this.faceTrackBackView) {
            res = await detectBackOfHeadByPose(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint);
          }
          if (this.isPoseDebug) {
            try {
              const debugPoseRes = await detectBodyByPose(this.faceTrackCanvas, null);
              if (debugPoseRes) {
                this.updateDebugPoseFromBox(pane, debugPoseRes, wideCamSnapshot, 'debug');
              }
            } catch (err) {
              console.warn('[Vr180Player] debug pose overlay error:', err);
            }
          }
          return res ? { box: res, useRealCam: false } : null;
        }

        const isBlockedOnnxCandidate = (box) => {
          if (!box) return true;
          if (sideConstraint) {
            if (sideConstraint.side === 'left' && box.cx > sideConstraint.boundaryX + 0.04) return true;
            if (sideConstraint.side === 'right' && box.cx < sideConstraint.boundaryX - 0.04) return true;
          }
          if (avoidCenter && Math.hypot(box.cx - avoidCenter.cx, box.cy - avoidCenter.cy) < 0.20) {
            return true;
          }
          return false;
        };

        // Step 0: デフォルト ONNX (AI画像認識) — バスト/Vゾーン追従かつ有効時はこちらを優先
        const useOnnxForTarget = this.aiUseOnnx;
        const usePoseForTarget = requestedType === 'vzone' ? this.vzoneUsePose : this.bustUsePose;
        const userInterval = Math.max(100, Math.min(1500, Number(this.faceTrackIntervalMs) || 250));
        const adaptiveOnnxInterval = Math.max(140, Math.round(userInterval * 0.9));
        if ((requestedType === 'bust' || requestedType === 'vzone') && useOnnxForTarget && !rt.onnxUnavailable) {
          const onnxInterval = adaptiveOnnxInterval;
          if (now - rt.lastOnnxAt >= onnxInterval) {
            rt.lastOnnxAt = now;
            try {
              const onnxResult = requestedType === 'vzone'
                ? await detectBestVzone(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint, { allowBackView: !!this.faceTrackBackView })
                : await detectBestBust(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint);
              if (onnxResult) {
                if (isBlockedOnnxCandidate(onnxResult)) {
                  rt.onnxMissCount += 1;
                  return { box: onnxResult, useRealCam: false };
                }
                cfg.bustMode = 'onnx';
                rt.poseMissCount = 0;
                rt.onnxMissCount = 0;
                rt.lastOnnxHitAt = now;
                rt.lastOnnxWorldPoint = wideCamSnapshot
                  ? this.screenToSpherePoint(onnxResult.cx, onnxResult.cy, wideCamSnapshot)
                  : rt.lastOnnxWorldPoint;
                rt.vzoneStablePoseAnchor = null;
                if (hasRealRoiFrame && rt.roiTracker && realCamSnapshot) {
                  const realBox = this.projectWideBoxToRealCamera(onnxResult, wideCamSnapshot, realCamSnapshot);
                  if (
                    realBox &&
                    realBox.cx >= 0.15 && realBox.cx <= 0.85 &&
                    realBox.cy >= 0.15 && realBox.cy <= 0.85 &&
                    realBox.width >= 0.10 && realBox.height >= 0.10 &&
                    realBox.width <= 0.72 && realBox.height <= 0.72
                  ) {
                    const focusedBox = {
                      cx: realBox.cx,
                      cy: realBox.cy,
                      width: Math.max(0.10, realBox.width * 0.78),
                      height: Math.max(0.10, realBox.height * 0.78)
                    };
                    if (rt.roiTracker.init(rt.roiCanvas, focusedBox)) {
                      rt.roiWorldPoint = this.screenToSpherePoint(onnxResult.cx, onnxResult.cy, wideCamSnapshot);
                      rt.roiLastFov = realCamSnapshot.fov;
                    }
                  }
                }
                return { box: onnxResult, useRealCam: false };
              }
              rt.onnxMissCount += 1;
            } catch (err) {
              console.warn('[bustTracker] ONNX detection unavailable, falling back to pose estimation:', err);
              rt.onnxUnavailable = true;
            }
          } else if (cfg.bustMode === 'onnx' || !usePoseForTarget) {
            return { hold: true };
          }
          // Vゾーン追従時: 直近で ONNX 認識位置がある場合は短時間の未検出で姿勢推定へ切り替えない
          if (requestedType === 'vzone' && rt.lastOnnxWorldPoint && rt.onnxMissCount < 4) {
            return { hold: true };
          }
        }

        // Step 1: 広角パス上で MediaPipe PoseLandmarker を実行（ONNX が使用できない・未検出時のフォールバック、または全身/上半身/トルソー/バストアップ用）
        const usePoseEngine = requestedType === 'body' || requestedType === 'upper' || requestedType === 'upper2' || requestedType === 'torso' || requestedType === 'busttop' || requestedType === 'bustup2' || ((requestedType === 'bust' || requestedType === 'vzone') && usePoseForTarget);
        let hybridModeActive = false;
        if (usePoseEngine) {
          let poseResult = null;
          if (requestedType === 'body') {
            poseResult = await detectBodyByPose(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint);
          } else if (requestedType === 'torso') {
            if (this.aiUseOnnx && !rt.onnxUnavailable) {
              const hasRecentOnnx = Boolean(
                (rt.lastOnnxVzoneBox && (now - rt.lastOnnxVzoneBoxAt <= 800)) ||
                (rt.lastOnnxBustBox && (now - rt.lastOnnxBustBoxAt <= 800))
              );
              const shouldRunOnnxTorso = now - rt.lastOnnxAt >= adaptiveOnnxInterval;
              if (!shouldRunOnnxTorso && hasRecentOnnx) {
                return { hold: true };
              }
              if (shouldRunOnnxTorso) {
                rt.lastOnnxAt = now;
                const onnxBoth = await detectBestBustAndVzone(
                  this.faceTrackCanvas,
                  rt.lastCenter,
                  avoidCenter,
                  preferredCenter,
                  sideConstraint,
                  { allowBackView: !!this.faceTrackBackView }
                ).catch(() => ({ bust: null, vzone: null }));
                const onnxBustRes = onnxBoth && onnxBoth.bust;
                const onnxVzoneRes = onnxBoth && onnxBoth.vzone;
                if (onnxBustRes && (!isBlockedOnnxCandidate(onnxBustRes) || (Array.isArray(onnxBustRes.candidates) && onnxBustRes.candidates.length >= 2))) {
                  rt.lastOnnxBustBox = onnxBustRes;
                  rt.lastOnnxBustBoxAt = now;
                } else if (now - rt.lastOnnxBustBoxAt > 700) {
                  rt.lastOnnxBustBox = null;
                }
                if (onnxVzoneRes && (!isBlockedOnnxCandidate(onnxVzoneRes) || (Array.isArray(onnxVzoneRes.candidates) && onnxVzoneRes.candidates.length >= 2))) {
                  rt.lastOnnxVzoneBox = onnxVzoneRes;
                  rt.lastOnnxVzoneBoxAt = now;
                } else if (now - rt.lastOnnxVzoneBoxAt > 700) {
                  rt.lastOnnxVzoneBox = null;
                }
              }
              const activeBust = (rt.lastOnnxBustBox && (now - rt.lastOnnxBustBoxAt <= 800)) ? rt.lastOnnxBustBox : null;
              const activeVzone = (rt.lastOnnxVzoneBox && (now - rt.lastOnnxVzoneBoxAt <= 800)) ? rt.lastOnnxVzoneBox : null;
              const onnxTorso = (activeBust || activeVzone)
                ? buildTorsoFromOnnx(activeBust, activeVzone, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint)
                : null;
              if (onnxTorso) {
                // ONNX（Vゾーン優先＋バスト）でトルソーを構築できた場合は骨格推論をスキップして描画負荷を抑える
                poseResult = onnxTorso;
                hybridModeActive = true;
              } else if (shouldRunOnnxTorso && !rt.onnxUnavailable && rt.lastCenter) {
                // 同一フレームでの ONNX + 骨格二重推論スパイクを避け、骨格フォールバックは次回サイクルへ分散する
                return { hold: true };
              } else {
                poseResult = await detectTorsoByPose(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint);
              }
            } else {
              poseResult = await detectTorsoByPose(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint);
            }
          } else if (requestedType === 'upper') {
            poseResult = await detectUpperBodyByPose(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint);
          } else if (requestedType === 'upper2') {
            const shouldRunOnnxVzone = !rt.onnxUnavailable && (now - rt.lastOnnxAt >= adaptiveOnnxInterval);
            if (shouldRunOnnxVzone) rt.lastOnnxAt = now;
            const [poseRes, onnxVzoneRes] = await Promise.all([
              detectUpperBodyByPose(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint),
              shouldRunOnnxVzone
                ? detectBestVzone(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint, { allowBackView: !!this.faceTrackBackView }).catch(err => {
                    console.warn('[bustTracker] ONNX detection unavailable in upper2:', err);
                    rt.onnxUnavailable = true;
                    return null;
                  })
                : Promise.resolve(undefined)
            ]);
            if (onnxVzoneRes !== undefined) {
              if (onnxVzoneRes && !isBlockedOnnxCandidate(onnxVzoneRes)) {
                rt.lastOnnxVzoneBox = onnxVzoneRes;
                rt.lastOnnxVzoneBoxAt = now;
              } else if (now - rt.lastOnnxVzoneBoxAt > 700) {
                rt.lastOnnxVzoneBox = null;
              }
            }
            const activeOnnxVzone = (rt.lastOnnxVzoneBox && (now - rt.lastOnnxVzoneBoxAt <= 800)) ? rt.lastOnnxVzoneBox : null;
            const merged = (poseRes && activeOnnxVzone) ? mergeHeadAndVzoneBoxes(poseRes, activeOnnxVzone) : null;
            if (merged) {
              poseResult = merged;
              hybridModeActive = true;
            } else {
              poseResult = poseRes;
            }
          } else if (requestedType === 'busttop') {
            poseResult = await detectBustTopByPose(
              this.faceTrackCanvas,
              rt.lastCenter,
              (isInverted, poseMeta) => this.getEffectiveBustOffset(pane, isInverted, poseMeta),
              this.resolvedActorCupSize,
              avoidCenter,
              preferredCenter,
              sideConstraint
            );
          } else if (requestedType === 'bustup2') {
            const shouldRunOnnxBust = !rt.onnxUnavailable && (now - rt.lastOnnxAt >= adaptiveOnnxInterval);
            if (shouldRunOnnxBust) rt.lastOnnxAt = now;
            const [poseRes, onnxBustRes] = await Promise.all([
              detectBustTopByPose(
                this.faceTrackCanvas,
                rt.lastCenter,
                (isInverted, poseMeta) => this.getEffectiveBustOffset(pane, isInverted, poseMeta),
                this.resolvedActorCupSize,
                avoidCenter,
                preferredCenter,
                sideConstraint
              ),
              shouldRunOnnxBust
                ? detectBestBust(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint).catch(err => {
                    console.warn('[bustTracker] ONNX detection unavailable in bustup2:', err);
                    rt.onnxUnavailable = true;
                    return null;
                  })
                : Promise.resolve(undefined)
            ]);
            if (onnxBustRes !== undefined) {
              if (onnxBustRes && !isBlockedOnnxCandidate(onnxBustRes)) {
                rt.lastOnnxBustBox = onnxBustRes;
                rt.lastOnnxBustBoxAt = now;
              } else if (now - rt.lastOnnxBustBoxAt > 700) {
                rt.lastOnnxBustBox = null;
              }
            }
            const activeOnnxBust = (rt.lastOnnxBustBox && (now - rt.lastOnnxBustBoxAt <= 800)) ? rt.lastOnnxBustBox : null;
            const merged = (poseRes && activeOnnxBust) ? mergeHeadAndBustBoxes(poseRes, activeOnnxBust) : null;
            if (merged) {
              poseResult = merged;
              hybridModeActive = true;
            } else {
              poseResult = poseRes;
            }
          } else if (requestedType === 'vzone') {
            poseResult = await detectVzoneByPose(this.faceTrackCanvas, rt.lastCenter, avoidCenter, preferredCenter, sideConstraint);
          } else {
            poseResult = await detectBustByPose(
              this.faceTrackCanvas,
              rt.lastCenter,
              (isInverted, poseMeta) => this.getEffectiveBustOffset(pane, isInverted, poseMeta),
              this.resolvedActorCupSize,
              avoidCenter,
              preferredCenter,
              sideConstraint
            );
          }

          // ROI モード中にカメラが大きく動いた場合、または 5秒に1回の定期補正タイミングでは一時的に骨格補正を ON にする
          const largeCameraMove = cfg.bustMode === 'roi' && this.hasCameraMovedSignificantly(rt.roiAnchorAngles, 0.28, pane);
          const periodicPoseDue = cfg.bustMode === 'roi' && (now - rt.lastPoseAt >= 5000);
          if (largeCameraMove || periodicPoseDue) {
            rt.poseCorrectionActive = true;
          }

          if (poseResult) {
            // 顔のアップシーンと判定された場合：
            // Vゾーンで直近に ONNX 認識位置を保持している場合は誤遷移を防いで ONNX 位置を維持する
            if (poseResult.isFaceCloseup && (requestedType === 'bust' || requestedType === 'vzone')) {
              if (requestedType === 'vzone' && rt.lastOnnxWorldPoint && (now - rt.lastOnnxHitAt < 6000)) {
                return { hold: true };
              }
              rt.poseMissCount = 0;
              rt.poseSpikeCount = 0;
              if (this.canZoomOutMore(pane)) {
                this.requestZoomOutForRedetect(pane);
                return { hold: true };
              }
              cfg.bustMode = 'face';
              const fineFace = await detectBestFace(this.faceTrackCanvas, rt.lastCenter);
              const fallbackBox = fineFace
                ? { ...fineFace, landmarks: poseResult.landmarks }
                : poseResult;
              return { box: fallbackBox, useRealCam: false, isFaceFallback: true };
            }

            // カメラが動いていなくても被写体が動いた場合を検出するため、現在のROIターゲット位置との差分も確認
            let roiWideShift = 0;
            if (cfg.bustMode === 'roi' && rt.roiWorldPoint && wideCamSnapshot) {
              const proj = rt.roiWorldPoint.clone().project(wideCamSnapshot);
              if (proj.z <= 1) {
                const ru = (proj.x + 1) * 0.5;
                const rv = (1 - proj.y) * 0.5;
                roiWideShift = Math.hypot(poseResult.cx - ru, poseResult.cy - rv);
              }
            }
            const subjectMovedSignificantly = cfg.bustMode === 'roi' && roiWideShift >= 0.10;

            // ROI モード中（lastCenter が古い状態）はスパイク拒否せず、Pose 追従中の極端な1フレーム飛びのみ1回確認する
            const jumpDist = (cfg.bustMode === 'pose' && rt.lastCenter)
              ? Math.hypot(poseResult.cx - rt.lastCenter.cx, poseResult.cy - rt.lastCenter.cy)
              : 0;
            const isSpike = jumpDist > 0.28;
            let isReliablePose = poseResult.score >= 0.32 && (!isSpike || rt.poseSpikeCount >= 1);

            if (isSpike && !isReliablePose) {
              rt.poseSpikeCount += 1;
            } else {
              rt.poseSpikeCount = 0;
            }

            // Vゾーンは姿勢変化で認識位置がぶれやすいため、直接腰ランドマークを一定確度・定点識別できた場合のみ採用する
            if (requestedType === 'vzone') {
              const hasOnnxHistory = Boolean(rt.lastOnnxWorldPoint && useOnnxForTarget && !rt.onnxUnavailable);
              const minPoseScore = hasOnnxHistory ? 0.58 : 0.52;
              const requiredStableCount = hasOnnxHistory ? 4 : 2;
              if (poseResult.hasDirectHip && poseResult.score >= minPoseScore && !isSpike) {
                const anchor = rt.vzoneStablePoseAnchor;
                if (anchor && Math.hypot(poseResult.cx - anchor.cx, poseResult.cy - anchor.cy) <= 0.045) {
                  anchor.cx = anchor.cx * 0.6 + poseResult.cx * 0.4;
                  anchor.cy = anchor.cy * 0.6 + poseResult.cy * 0.4;
                  anchor.count += 1;
                } else {
                  rt.vzoneStablePoseAnchor = { cx: poseResult.cx, cy: poseResult.cy, count: 1 };
                }
                isReliablePose = rt.vzoneStablePoseAnchor.count >= requiredStableCount;
              } else {
                rt.vzoneStablePoseAnchor = null;
                isReliablePose = false;
              }
            }

            if (isReliablePose) {
              rt.poseRecoverCount += 1;
              // ROI モードからの復帰は、5秒定期補正・カメラ大移動・被写体移動、または安定骨格2回連続検出時に行う
              const canUsePoseNow = cfg.bustMode !== 'roi' ||
                rt.poseCorrectionActive ||
                periodicPoseDue ||
                subjectMovedSignificantly ||
                rt.poseRecoverCount >= 2;

              if (canUsePoseNow) {
                if (cfg.bustMode === 'recover') {
                  rt.targetFov = null;
                }
                rt.poseMissCount = 0;
                rt.roiStepCount = 0;
                rt.poseCorrectionActive = false;
                rt.lastPoseAt = now;
                cfg.bustMode = hybridModeActive ? 'hybrid' : 'pose';
                const curAngles = this.getCurrentCameraSpherical(pane);
                if (curAngles) rt.roiAnchorAngles = curAngles;

                // Step 2: 安定な骨格検出時のみ実カメラ側 ROI トラッカーを最新化
                if (hasRealRoiFrame && rt.roiTracker && realCamSnapshot) {
                  const realBox = this.projectWideBoxToRealCamera(poseResult, wideCamSnapshot, realCamSnapshot);
                  if (
                    realBox &&
                    realBox.cx >= 0.15 && realBox.cx <= 0.85 &&
                    realBox.cy >= 0.15 && realBox.cy <= 0.85 &&
                    realBox.width >= 0.10 && realBox.height >= 0.10 &&
                    realBox.width <= 0.72 && realBox.height <= 0.72
                  ) {
                    const focusedBox = {
                      cx: realBox.cx,
                      cy: realBox.cy,
                      width: Math.max(0.10, realBox.width * 0.78),
                      height: Math.max(0.10, realBox.height * 0.78)
                    };
                    if (rt.roiTracker.init(rt.roiCanvas, focusedBox)) {
                      rt.roiWorldPoint = this.screenToSpherePoint(poseResult.cx, poseResult.cy, wideCamSnapshot);
                      rt.roiLastFov = realCamSnapshot.fov;
                    }
                  }
                }
                return { box: poseResult, useRealCam: false };
              }
            } else {
              rt.poseRecoverCount = 0;
            }

            // 骨格認識の精度低下・スパイク発生時はカメラをそちらへ動かさず、ROI モードで制御する
            rt.poseMissCount += 1;
          } else {
            rt.poseSpikeCount = 0;
            rt.poseRecoverCount = 0;
            rt.poseMissCount += 1;
          }
        }

        // 瞬間的な検出抜け・低信頼（1フレーム目）では直前の目標位置をホールドし、誤飛び移りを防ぐ
        if (usePoseEngine && rt.poseMissCount === 1 && ((rt.roiTracker && rt.roiTracker.initialized) || rt.targetAngles)) {
          return { hold: true };
        }

        // Step 3: 骨格が未検出の間は、すぐズームアウトせずに ROI モードで静かにカメラを制御する
        if (usePoseEngine && hasRealRoiFrame && realCamSnapshot && rt.roiTracker && rt.roiTracker.initialized) {
          if (cfg.bustMode !== 'roi') {
            cfg.bustMode = 'roi';
            const curAngles = this.getCurrentCameraSpherical(pane);
            if (curAngles) rt.roiAnchorAngles = curAngles;
          }
          rt.roiStepCount += 1;
          const isWarmup = rt.roiStepCount <= 2;
          const predictedBox = this.predictRoiBoxOnRealCamera(realCamSnapshot, pane);
          const roiRes = predictedBox
            ? rt.roiTracker.update(rt.roiCanvas, predictedBox, isWarmup
                ? { radiusScale: 0.55, spatialWeight: 0.42, allowTemplateUpdate: false, maxJumpNorm: 0.05 }
                : { radiusScale: 0.90, spatialWeight: 0.30, allowTemplateUpdate: true, maxJumpNorm: 0.08 })
            : { lost: true, lostCount: (rt.roiTracker.lostCount += 1), score: 0 };

          if (roiRes && !roiRes.lost) {
            rt.roiWorldPoint = this.screenToSpherePoint(roiRes.cx, roiRes.cy, realCamSnapshot);
            rt.roiLastFov = realCamSnapshot.fov;
            return { box: roiRes, useRealCam: true, isWarmup };
          }

          // ROI がロストしても即座にズームアウトせず現在位置で待機。
          // ただし Vゾーンで直近 ONNX 位置を保持している間は、勝手なズームアウトで ONNX 位置を離れないようにする
          if (roiRes && roiRes.lost) {
            if (requestedType === 'vzone' && rt.lastOnnxWorldPoint && (now - rt.lastOnnxHitAt < 6000)) {
              return { hold: true };
            }
            const movedFar = rt.poseCorrectionActive || this.hasCameraMovedSignificantly(rt.roiAnchorAngles, 0.28, pane);
            if ((movedFar && roiRes.lostCount >= 4) || roiRes.lostCount >= 6) {
              if (this.triggerBustZoomOutRecovery(pane)) {
                return { recovered: true };
              }
            }
            return { hold: true };
          }
        }

        // 骨格・ROIともに取れない場合でも、これ以上ズームアウトできない状態で大きな顔が映っていれば一時的に顔追従する
        if ((requestedType === 'bust' || requestedType === 'vzone') && rt.poseMissCount >= 2) {
          if (requestedType === 'vzone' && rt.lastOnnxWorldPoint && (now - rt.lastOnnxHitAt < 6000)) {
            return { hold: true };
          }
          const fallbackFace = await detectBestFace(this.faceTrackCanvas, rt.lastCenter);
          if (fallbackFace && fallbackFace.height >= 0.14) {
            if (this.canZoomOutMore(pane)) {
              this.requestZoomOutForRedetect(pane);
              return { hold: true };
            }
            cfg.bustMode = 'face';
            return { box: fallbackFace, useRealCam: false, isFaceFallback: true };
          }
        }
        return null;
      };

      runDetection()
        .then(async result => {
          if (!cfg.enabled || cfg.targetType !== requestedType) return;
          if (result && result.recovered) {
            return;
          }
          if (result && result.hold) {
            cfg.detected = true;
            return;
          }
          if (!result || !result.box) {
            cfg.detected = false;
            rt.stableDetectStreak = 0;
            // ロスト時に直前の移動目標へ惰性で回転し続けないよう回転目標は解除してその場に静止させる
            rt.targetAngles = null;
            rt.lastDelta = null;
            rt.zoomTriggerCount = 0;
            rt.isRecentering = false;
            rt.offCenterSince = 0;

            // 上半身モードでズームインし過ぎて被写体を見失った場合、一旦ズームアウトして再検出する
            if (requestedType === 'upper' || requestedType === 'upper2') {
              const nowMiss = performance.now();
              if (cfg.bustMode === 'recover' && nowMiss < rt.recoverUntil) {
                return;
              }
              rt.upperLostCount = (rt.upperLostCount || 0) + 1;
              if (rt.upperLostCount >= 2 && this.canZoomOutMore(pane) && (nowMiss - (rt.lastCorrectionAt || 0) >= 3500)) {
                const { cam } = this.getFaceTrackCameraAndControls(pane);
                cfg.bustMode = 'recover';
                rt.lastCorrectionAt = nowMiss;
                rt.recoverUntil = nowMiss + 750;
                rt.upperLostCount = 0;
                if (this.isDistortionCorrected) {
                  rt.targetDist = Math.max(100, Number(this.tuningMaxDist) || 1200);
                }
                rt.targetFov = Math.min(this.maxFov, Math.max((cam ? cam.fov : 65) + 18, 85));
                this.needsUpdate = true;
                return;
              }
            }

            if (cfg.bustMode !== 'recover') {
              rt.targetFov = null;
              rt.targetDist = null;
            }
            // 迷い抑制ON時は、上半身/全身への自動切替による探索回転も行わない
            if (
              !this.faceTrackHoldOnLost &&
              rt.initialSearchPending &&
              rt.fallbackStage < 2 &&
              (requestedType === 'face' || requestedType === 'mouth' || requestedType === 'bust' || requestedType === 'vzone')
            ) {
              rt.initialMissCount += 1;
              const missLimit = (requestedType === 'face' || requestedType === 'mouth') ? 5 : 3;
              if (rt.initialMissCount >= missLimit) {
                const nextStage = rt.fallbackStage + 1;
                const stageType = nextStage === 1 ? 'upper' : 'body';
                rt.fallbackStage = nextStage;
                rt.pendingRestoreTargetType = requestedType;
                rt.pendingRestoreAt = performance.now();
                rt.pendingRestoreStageDetectedAt = 0;
                this.resetTrackingRuntimeState(pane, true);
                cfg.targetType = stageType;
                cfg.targetRatio = this.getDefaultRatioForType(stageType, pane);
                this.needsUpdate = true;
              }
            }
            return;
          }
          let face = result.box;
          if (requestedType === 'upper' || requestedType === 'upper2') {
            rt.upperLostCount = 0;
            if (cfg.bustMode === 'recover') {
              cfg.bustMode = 'pose';
            }
          }
          const sourceCam = result.useRealCam ? realCamSnapshot : wideCamSnapshot;
          const resultNow = performance.now();
          if (!result.useRealCam && !result.isFaceFallback && rt.lastCenter &&
              Math.hypot(face.cx - rt.lastCenter.cx, face.cy - rt.lastCenter.cy) < 0.025) {
            rt.stableDetectStreak = Math.min(10, rt.stableDetectStreak + 1);
          } else {
            rt.stableDetectStreak = 0;
          }

          // 出演者指定モード中(Pose系): 密着等で本人の骨格が欠落し別人の骨格が返った場合は破棄し、YuNet顔座標から上半身ボックスを合成して追従を維持する
          const isPoseTarget = (
            requestedType === 'upper' || requestedType === 'upper2' ||
            requestedType === 'busttop' || requestedType === 'bustup2' ||
            requestedType === 'torso' || requestedType === 'body'
          );
          if (isPoseTarget && this.lockedCastActorId !== null && lastPreferredCenter && !result.useRealCam && !result.isFaceFallback) {
            const poseHead = this.getPoseHeadAnchor(face);
            const dxHead = poseHead ? Math.abs(poseHead.cx - lastPreferredCenter.cx) : 0;
            const dHead = poseHead ? Math.hypot(poseHead.cx - lastPreferredCenter.cx, (poseHead.cy - lastPreferredCenter.cy) * 0.7) : 0;
            if (dxHead > 0.14 || dHead > 0.18) {
              let fallbackYuNet = null;
              if (Array.isArray(rt.lastYuNetFaces) && (resultNow - (rt.lastYuNetFacesAt || 0) <= 4500)) {
                let bestD = 0.16;
                for (let i = 0; i < rt.lastYuNetFaces.length; i++) {
                  const yf = rt.lastYuNetFaces[i];
                  if (!yf) continue;
                  const yd = Math.hypot(yf.cx - lastPreferredCenter.cx, (yf.cy - lastPreferredCenter.cy) * 0.7);
                  if (yd < bestD) {
                    bestD = yd;
                    fallbackYuNet = yf;
                  }
                }
              }
              if (fallbackYuNet) {
                const fw = Math.max(0.06, fallbackYuNet.width || 0.12);
                const fh = Math.max(0.06, fallbackYuNet.height || 0.14);
                const yShift = (requestedType === 'busttop' || requestedType === 'bustup2') ? fh * 0.55 : fh * 0.95;
                const hMul = (requestedType === 'busttop' || requestedType === 'bustup2') ? 2.4 : 3.6;
                const wMul = (requestedType === 'busttop' || requestedType === 'bustup2') ? 2.2 : 2.8;
                face = {
                  cx: fallbackYuNet.cx,
                  cy: Math.min(0.95, fallbackYuNet.cy + yShift),
                  width: Math.min(0.92, fw * wMul),
                  height: Math.min(0.95, fh * hMul),
                  score: fallbackYuNet.score || 0.6,
                  source: 'face-pose-fallback',
                  landmarks: fallbackYuNet.landmarks || null,
                  candidates: rt.lastYuNetFaces
                };
              } else {
                // 本人のYuNet顔も一時的に取れない場合は別人骨格へ飛ばず現在位置を保持
                cfg.detected = true;
                return;
              }
            }
          }

          const embedSrcCanvas = hasHighResFrame && this.faceEmbedCanvas ? this.faceEmbedCanvas : this.faceTrackCanvas;
          // 顔特徴ベクトル (ImageEmbedder) による本人照合・フォーカス移動防止
          const distFromLockBase = lastPreferredCenter
            ? Math.hypot(face.cx - lastPreferredCenter.cx, face.cy - lastPreferredCenter.cy)
            : 0;
          let switchedByEmbedding = false;
          if (!result.useRealCam && !result.isFaceFallback && rt.lockedFaceEmbeddings.length > 0) {
            const embedMatch = await this.resolveByFaceEmbedding(pane, face, resultNow, distFromLockBase, lastPreferredCenter, embedSrcCanvas, sourceCam);
            if (!cfg.enabled || cfg.targetType !== requestedType) return;
            if (embedMatch && embedMatch.matchedCandidate) {
              const mc = embedMatch.matchedCandidate;
              face = {
                ...face,
                cx: mc.cx,
                cy: mc.cy,
                width: mc.width || face.width,
                height: mc.height || face.height,
                score: mc.score || face.score,
                landmarks: mc.landmarks || face.landmarks
              };
              switchedByEmbedding = true;
              rt.lockLostAt = 0;
              rt.lastCenter = { cx: mc.cx, cy: mc.cy };
              const matchedWorld = this.screenToSpherePoint(mc.cx, mc.cy, sourceCam);
              if (matchedWorld) {
                rt.personWorldPoint = matchedWorld;
                rt.lockedPersonWorldPoint = matchedWorld.clone();
              }
              if (this.lockedCastActorId !== null) {
                rt.lockedPersonSide = null;
              }
            } else if (embedMatch && embedMatch.isMismatch) {
              if (!rt.lockLostAt) {
                rt.lockLostAt = resultNow;
              }
              if (resultNow - rt.lockLostAt < 2200) {
                cfg.detected = true;
                return;
              }
            }
          }

          // 複数人環境/左右別人物追従中: ロック中人物を見失った瞬間に別の人物へ飛び移るのを防ぐ
          // ※ ArcFace 本人照合で明示的に切り替え先が確定したフレームはスキップする
          if (!switchedByEmbedding && face.source !== 'face-pose-fallback' && !result.useRealCam && !result.isFaceFallback && lastPreferredCenter) {
            const distFromLock = Math.hypot(face.cx - lastPreferredCenter.cx, face.cy - lastPreferredCenter.cy);
            const nearAvoid = Boolean(lastAvoidCenter && Math.hypot(face.cx - lastAvoidCenter.cx, face.cy - lastAvoidCenter.cy) < 0.22);
            const hasMultiHistory = resultNow - rt.multiPersonSeenAt <= 3500;
            let minOtherDist = Infinity;
            for (let i = 0; i < lastOtherCenters.length; i++) {
              const d = Math.hypot(face.cx - lastOtherCenters[i].cx, face.cy - lastOtherCenters[i].cy);
              if (d < minOtherDist) minOtherDist = d;
            }
            if (lastAvoidCenter) {
              const dAvoid = Math.hypot(face.cx - lastAvoidCenter.cx, face.cy - lastAvoidCenter.cy);
              if (dAvoid < minOtherDist) minOtherDist = dAvoid;
            }
            const crossedSideBoundary = Boolean(
              lastSideConstraint &&
              ((lastSideConstraint.side === 'left' && face.cx > lastSideConstraint.boundaryX + 0.04) ||
               (lastSideConstraint.side === 'right' && face.cx < lastSideConstraint.boundaryX - 0.04))
            );
            const closerToOtherPerson = distFromLock > 0.14 && minOtherDist < distFromLock * 0.92;
            if (crossedSideBoundary || closerToOtherPerson || (distFromLock > 0.25 && (hasMultiHistory || nearAvoid)) || (nearAvoid && distFromLock > 0.14)) {
              if (!rt.lockLostAt) {
                rt.lockLostAt = resultNow;
              }
              const holdTimeout = nearAvoid ? 2600 : 1800;
              if (resultNow - rt.lockLostAt < holdTimeout) {
                cfg.detected = true;
                return;
              }
            }
          }

          cfg.detected = true;
          rt.lockLostAt = 0;
          rt.initialSearchPending = false;
          rt.initialMissCount = 0;
          if (requestedType === 'face' || requestedType === 'mouth' || requestedType === 'bust' || requestedType === 'vzone') {
            rt.fallbackStage = 0;
          }
          if ((requestedType === 'upper' || requestedType === 'body') && rt.pendingRestoreTargetType && !rt.pendingRestoreStageDetectedAt) {
            rt.pendingRestoreStageDetectedAt = resultNow;
          }
          if (!result.useRealCam) {
            rt.lastCenter = { cx: face.cx, cy: face.cy };
            if (!result.isFaceFallback) {
              const lockWorld = this.screenToSpherePoint(face.cx, face.cy, sourceCam);
              if (lockWorld) {
                rt.lockedPersonWorldPoint = lockWorld;
              }
              this.learnLockedFaceEmbedding(pane, face, resultNow, distFromLockBase, embedSrcCanvas);
            }
            this.updateDetectedPersonsForPane(pane, face, sourceCam, resultNow);
          }
          if (this.isPoseDebug) {
            this.updateDebugPoseFromBox(pane, face, sourceCam, cfg.bustMode, result.useRealCam ? null : lastAvoidCenter);
          }

          const { cam: liveCam } = this.getFaceTrackCameraAndControls(pane);
          const liveFov = liveCam ? liveCam.fov : this.currentFov;
          const liveTan = Math.tan((Math.max(5, liveFov) * Math.PI) / 360);
          const srcTan = Math.tan((Math.max(5, sourceCam.fov) * Math.PI) / 360);
          const fovScale = result.useRealCam ? 1 : (srcTan / Math.max(1e-4, liveTan));

          const rawErrX = (face.cx - 0.5) * fovScale;
          const rawErrY = (face.cy - 0.5) * fovScale;
          const absErrX = Math.abs(rawErrX);
          const absErrY = Math.abs(rawErrY);
          const errDist = Math.hypot(rawErrX, rawErrY);

          const userDeadzone = Math.max(0, Math.min(0.20, Number(this.faceTrackDeadzone) || 0));
          const entryThreshold = result.isWarmup ? Math.max(0.035, userDeadzone) : userDeadzone;
          // ヒステリシス解除閾値：一度追従が発動したら遊びの外縁ではなく中央付近(最大±2%)までしっかり戻す
          const exitThreshold = Math.min(0.02, Math.max(0.008, entryThreshold * 0.35));

          const outsideEntry = absErrX >= entryThreshold || absErrY >= entryThreshold;
          const insideExit = absErrX < exitThreshold && absErrY < exitThreshold;

          // 定期的な微ズレ補正（追加推論ゼロ）：遊び範囲内でも 2.5% 以上ズレた状態が 1.8 秒続いたら中央へ戻す
          let periodicRecenterDue = false;
          if (!outsideEntry && !insideExit && (absErrX >= 0.025 || absErrY >= 0.025)) {
            if (!rt.offCenterSince) {
              rt.offCenterSince = resultNow;
            } else if (resultNow - rt.offCenterSince >= 1800) {
              periodicRecenterDue = true;
            }
          } else {
            rt.offCenterSince = 0;
          }

          if (outsideEntry || periodicRecenterDue) {
            rt.isRecentering = true;
            rt.offCenterSince = 0;
          } else if (insideExit) {
            rt.isRecentering = false;
          }

          if (!rt.isRecentering) {
            // 遊び範囲内かつ再センタリング中でない場合は、軽微な揺れ・ドリフトを無視
            rt.lastDelta = null;
            rt.targetAngles = null;
          } else {
            const exactTarget = this.screenToTargetSpherical(face.cx, face.cy, sourceCam, orbitRadius);
            if (exactTarget) {
              // 逆向き振動時のみブレンド率を下げて滑らかに抑え、目標更新自体は止めない（デッドロック防止）
              let jitterDamping = 1.0;
              if ((requestedType === 'bust' || requestedType === 'busttop' || requestedType === 'bustup2' || requestedType === 'torso' || requestedType === 'upper' || requestedType === 'upper2' || requestedType === 'vzone' || requestedType === 'body') && rt.targetAngles) {
                let dT = exactTarget.theta - rt.targetAngles.theta;
                while (dT > Math.PI) dT -= Math.PI * 2;
                while (dT < -Math.PI) dT += Math.PI * 2;
                const dP = exactTarget.phi - rt.targetAngles.phi;
                const stepAng = Math.hypot(dT, dP);

                if (rt.lastDelta) {
                  const dot = dT * rt.lastDelta.dT + dP * rt.lastDelta.dP;
                  if (dot < 0 && stepAng > 0.03) {
                    jitterDamping = 0.45;
                  }
                }
                rt.lastDelta = { dT, dP };
              }

              // 移動量に応じたブレンド補正：大きくズレたときほど素早く中央へ追いつかせる
              const moveBoost = errDist > 0.14 ? Math.min(0.25, (errDist - 0.14) * 1.1) : 0;
              const baseBlend = result.useRealCam
                ? (result.isWarmup ? 0.28 : Math.min(0.75, 0.45 + moveBoost))
                : Math.min(0.90, 0.65 + moveBoost);
              const blend = baseBlend * jitterDamping;
              if (rt.targetAngles) {
                let dT = exactTarget.theta - rt.targetAngles.theta;
                while (dT > Math.PI) dT -= Math.PI * 2;
                while (dT < -Math.PI) dT += Math.PI * 2;
                rt.targetAngles = {
                  theta: rt.targetAngles.theta + dT * blend,
                  phi: Math.max(0.15, Math.min(Math.PI - 0.15, rt.targetAngles.phi + (exactTarget.phi - rt.targetAngles.phi) * blend))
                };
              } else {
                rt.targetAngles = exactTarget;
              }
            }
          }

          // ROI 追従中および一時的顔アップフォールバック中、ホイールズーム補間中は自動ズーム更新をホールド
          if (!result.useRealCam && !result.isFaceFallback && this.faceTrackAutoZoom && face.height > 0.01 && now >= (rt.wheelZoomBoostUntil || 0)) {
            // 広角検出時は実カメラFOVでの見かけサイズへ換算してから平滑化
            const liveAspect = liveCam ? Math.max(0.4, liveCam.aspect || 1) : 1;
            const srcAspect = Math.max(0.4, sourceCam.aspect || 1);
            const scaleRatio = srcTan / Math.max(1e-4, liveTan);
            const apparentHeight = result.useRealCam
              ? face.height
              : face.height * scaleRatio;
            // 全身・上半身・上半身AI・トルソー・バストアップ・バストアップAIは横幅も収める、Vゾーンは横幅に引っ張られすぎないよう係数を抑える
            let apparentSize = apparentHeight;
            if ((requestedType === 'body' || requestedType === 'upper' || requestedType === 'upper2' || requestedType === 'torso' || requestedType === 'busttop' || requestedType === 'bustup2' || requestedType === 'vzone') && face.width > 0.02) {
              const apparentWidth = face.width * scaleRatio * (srcAspect / liveAspect);
              const widthFactor = requestedType === 'vzone' ? 0.72 : 1.0;
              apparentSize = Math.max(apparentHeight, apparentWidth * widthFactor);
            }
            if (cfg.bustMode === 'onnx') {
              // ONNX は露出部位のみのタイトな枠になるため補正するが、近距離で元々大きい枠が過大評価されないよう上乗せ上限を設ける
              if (requestedType === 'bust') {
                apparentSize = Math.min(apparentSize * 1.38, apparentSize + 0.14);
              } else if (requestedType === 'vzone') {
                apparentSize = Math.min(apparentSize * 1.55, apparentSize + 0.14);
              }
            }

            rt.smoothHeight = rt.smoothHeight == null
              ? apparentSize
              : rt.smoothHeight * 0.62 + apparentSize * 0.38;

            const ratioBounds = getPartRatioBounds(requestedType);
            const targetRatio = Math.max(ratioBounds.min, Math.min(ratioBounds.max, Number(cfg.targetRatio) || 0.45));
            const baseDeadzone = Math.max(0.03, Math.min(0.25, Number(this.faceTrackZoomDeadzone) || 0.05));
            const isFaceOrMouth = requestedType === 'face' || requestedType === 'mouth';
            const deadzone = isFaceOrMouth ? Math.min(baseDeadzone, 0.05) : baseDeadzone;
            const sizeDiff = Math.abs(rt.smoothHeight - targetRatio);
            const isTooSmall = rt.smoothHeight < targetRatio - deadzone;
            const triggerNeeded = (isFaceOrMouth || isTooSmall || sizeDiff >= deadzone * 1.6) ? 1 : 2;

            if (sizeDiff >= deadzone) {
              rt.zoomTriggerCount += 1;
              if (rt.zoomTriggerCount >= triggerNeeded) {
                if (this.isDistortionCorrected) {
                  // ゆがみ補正モード: まず距離ズーム(FOV=correctedFov固定)を最優先し、範囲外の時のみFOVを調整する
                  const baseFov = Math.max(this.minFov, Math.min(this.maxFov, Number(this.correctedFov) || 50));
                  const baseTan = Math.tan((baseFov * Math.PI) / 360);
                  const { ctrl: liveCtrl } = this.getFaceTrackCameraAndControls(pane);
                  const curDist = (liveCam && liveCtrl) ? liveCam.position.distanceTo(liveCtrl.target) : 100;
                  const minD = Math.max(10, Number(this.tuningMinDist) || 10);
                  const maxD = Math.max(minD + 10, Number(this.tuningMaxDist) || 1200);

                  const curFovZoom = baseTan / Math.max(1e-4, liveTan);
                  const curDistZoom = 1100 / (1000 + Math.max(10, curDist));
                  const curTotalZoom = curFovZoom * curDistZoom;
                  const targetTotalZoom = curTotalZoom * (targetRatio / Math.max(0.02, rt.smoothHeight));

                  const maxDistZoom = 1100 / (1000 + minD);
                  const minDistZoom = 1100 / (1000 + maxD);

                  if (targetTotalZoom >= minDistZoom && targetTotalZoom <= maxDistZoom) {
                    rt.targetDist = Math.max(minD, Math.min(maxD, 1100 / targetTotalZoom - 1000));
                    rt.targetFov = baseFov;
                  } else if (targetTotalZoom > maxDistZoom) {
                    rt.targetDist = minD;
                    const neededFovZoom = targetTotalZoom / maxDistZoom;
                    const desiredTan = baseTan / Math.max(1e-4, neededFovZoom);
                    const desiredFov = (2 * Math.atan(desiredTan) * 180) / Math.PI;
                    rt.targetFov = Math.max(this.minFov, Math.min(this.maxFov, desiredFov));
                  } else {
                    rt.targetDist = maxD;
                    const neededFovZoom = targetTotalZoom / minDistZoom;
                    const desiredTan = baseTan / Math.max(1e-4, neededFovZoom);
                    const desiredFov = (2 * Math.atan(desiredTan) * 180) / Math.PI;
                    // バスト・Vゾーンの自動ズームアウト時は歪みと極小化を防ぐため基準FOV+16°(最低66°)までに制限する
                    const isBustOrVzone = requestedType === 'bust' || requestedType === 'vzone';
                    const autoZoomMaxFov = isBustOrVzone
                      ? Math.min(this.maxFov, Math.max(baseFov + 16, 66))
                      : this.maxFov;
                    rt.targetFov = Math.max(this.minFov, Math.min(autoZoomMaxFov, desiredFov));
                  }
                } else {
                  rt.targetDist = null;
                  const desiredTan = liveTan * (rt.smoothHeight / targetRatio);
                  const desiredFov = (2 * Math.atan(desiredTan) * 180) / Math.PI;
                  const isBustOrVzone = requestedType === 'bust' || requestedType === 'vzone';
                  const autoZoomMaxFov = isBustOrVzone
                    ? Math.min(this.maxFov, Math.max(Number(this.defaultFov) + 8, 83))
                    : this.maxFov;
                  rt.targetFov = Math.max(this.minFov, Math.min(autoZoomMaxFov, desiredFov));
                }
              }
            } else {
              rt.zoomTriggerCount = 0;
              if (sizeDiff < deadzone * 0.65) {
                rt.targetFov = null;
                rt.targetDist = null;
              }
            }
          }
          this.needsUpdate = true;
        })
        .catch(err => {
          console.error('[Vr180Player] tracking error:', err);
          cfg.detected = false;
        })
        .finally(() => {
          this.faceTrackBusy = false;
        });
    },
    applyFaceTrackingStepForPane(pane) {
      const cfg = this.paneTrack[pane];
      const rt = this.paneRuntime[pane];
      if (!cfg || !rt || !cfg.enabled) return;

      const now = performance.now();
      const dt = rt.lastStepAt > 0
        ? Math.min(0.05, Math.max(0.005, (now - rt.lastStepAt) / 1000))
        : 0.016;
      rt.lastStepAt = now;

      if (now < rt.pauseUntil) return;
      const { cam, ctrl } = this.getFaceTrackCameraAndControls(pane);
      if (!cam || !ctrl) return;

      if (rt.targetAngles) {
        const offset = new THREE.Vector3().subVectors(cam.position, ctrl.target);
        const spherical = new THREE.Spherical().setFromVector3(offset);

        let dTheta = rt.targetAngles.theta - spherical.theta;
        while (dTheta > Math.PI) dTheta -= Math.PI * 2;
        while (dTheta < -Math.PI) dTheta += Math.PI * 2;
        const dPhi = rt.targetAngles.phi - spherical.phi;

        const angDist = Math.hypot(dTheta, dPhi);
        if (angDist > 0.001) {
          // 距離に応じた非線形ゲイン：近いときはごく穏やか、離れるほど自然に追いつく
          const u = Math.min(1, angDist / 0.45);
          const adaptiveGain = 0.30 + 1.45 * Math.pow(u, 1.35);
          const speed = Math.max(0.5, Math.min(5.0, Number(this.faceTrackSpeed) || 1.8));
          const alpha = 1 - Math.exp(-speed * adaptiveGain * dt);

          let stepTheta = dTheta * alpha;
          let stepPhi = dPhi * alpha;
          const stepNorm = Math.hypot(stepTheta, stepPhi);
          const maxStep = (0.35 + speed * 0.45) * dt;
          if (stepNorm > maxStep && stepNorm > 0) {
            const scale = maxStep / stepNorm;
            stepTheta *= scale;
            stepPhi *= scale;
          }

          spherical.theta += stepTheta;
          spherical.phi = Math.max(0.15, Math.min(Math.PI - 0.15, spherical.phi + stepPhi));
          offset.setFromSpherical(spherical);
          cam.position.copy(ctrl.target).add(offset);
          cam.lookAt(ctrl.target);
          this.needsUpdate = true;
        }
      }

      const isWheelZoomActive = now < (rt.wheelZoomBoostUntil || 0);

      if ((this.faceTrackAutoZoom || cfg.bustMode === 'recover' || isWheelZoomActive) && typeof rt.targetDist === 'number') {
        const offset = new THREE.Vector3().subVectors(cam.position, ctrl.target);
        const spherical = new THREE.Spherical().setFromVector3(offset);
        const minD = Math.max(10, Number(this.tuningMinDist) || 10);
        const maxD = Math.max(minD + 10, Number(this.tuningMaxDist) || 1200);
        const clampedTargetDist = Math.max(minD, Math.min(maxD, rt.targetDist));
        const diffDist = clampedTargetDist - spherical.radius;
        if (Math.abs(diffDist) > (isWheelZoomActive ? 0.5 : 1.5)) {
          let stepDist;
          if (isWheelZoomActive) {
            const wheelAlpha = 1 - Math.exp(-16 * dt);
            stepDist = diffDist * wheelAlpha;
          } else {
            const uDist = Math.min(1, Math.abs(diffDist) / 250);
            const adaptiveDistGain = 0.30 + 1.25 * Math.pow(uDist, 1.25);
            const baseZoomSpeed = Math.max(0.2, Math.min(3.0, Number(this.faceTrackZoomSpeed) || 0.8));
            const distAlpha = 1 - Math.exp(-baseZoomSpeed * adaptiveDistGain * dt);
            const maxDistStep = (60 + baseZoomSpeed * 180) * dt;
            stepDist = Math.sign(diffDist) * Math.min(Math.abs(diffDist * distAlpha), maxDistStep);
          }

          spherical.radius = Math.max(minD, Math.min(maxD, spherical.radius + stepDist));
          offset.setFromSpherical(spherical);
          cam.position.copy(ctrl.target).add(offset);
          cam.lookAt(ctrl.target);
          if (cam === this.getActiveCamera()) {
            this.currentDistance = Math.round(spherical.radius);
          }
          this.needsUpdate = true;
        }
      }

      if ((this.faceTrackAutoZoom || cfg.bustMode === 'recover' || isWheelZoomActive) && typeof rt.targetFov === 'number') {
        const diffFov = rt.targetFov - cam.fov;
        const fovDist = Math.abs(diffFov);
        if (fovDist > (isWheelZoomActive ? 0.05 : 0.15)) {
          let stepFov;
          if (isWheelZoomActive) {
            const wheelAlpha = 1 - Math.exp(-16 * dt);
            stepFov = diffFov * wheelAlpha;
          } else {
            // ズームも距離に応じた緩やかな加減速＋最大変化速度制限
            const uFov = Math.min(1, fovDist / 25);
            const adaptiveZoomGain = 0.28 + 1.15 * Math.pow(uFov, 1.3);
            const baseZoomSpeed = Math.max(0.2, Math.min(3.0, Number(this.faceTrackZoomSpeed) || 0.8));
            const zoomSpeed = cfg.bustMode === 'recover' ? Math.max(1.5, baseZoomSpeed) : baseZoomSpeed;
            const fovAlpha = 1 - Math.exp(-zoomSpeed * adaptiveZoomGain * dt);
            const maxFovStep = (4 + zoomSpeed * 8) * dt;
            stepFov = Math.sign(diffFov) * Math.min(Math.abs(diffFov * fovAlpha), maxFovStep);
          }

          cam.fov = Math.max(this.minFov, Math.min(this.maxFov, cam.fov + stepFov));
          cam.updateProjectionMatrix();
          if (cam === this.getActiveCamera()) {
            this.currentFov = cam.fov;
          }
          this.needsUpdate = true;
        }
      }
    },
    applyFaceTrackingStep() {
      this.applyFaceTrackingStepForPane('left');
      if (this.doubleAngle) {
        this.applyFaceTrackingStepForPane('right');
      }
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
        uHighlightCompress: { value: 0.0 }
      };
      this.vr.enhanceUniforms = enhanceUniforms;
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uEnhanceEnabled = enhanceUniforms.uEnhanceEnabled;
        shader.uniforms.uBrightness = enhanceUniforms.uBrightness;
        shader.uniforms.uContrast = enhanceUniforms.uContrast;
        shader.uniforms.uHighlightCompress = enhanceUniforms.uHighlightCompress;
        shader.fragmentShader =
          'uniform float uEnhanceEnabled;\n' +
          'uniform float uBrightness;\n' +
          'uniform float uContrast;\n' +
          'uniform float uHighlightCompress;\n' +
          shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `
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
      // projection に応じて初期モードを自動判定
      this.viewMode = file.projection === 'flat' ? 'flat' : 'vr';
      this.vrProjectionMode = (file.projection === 'fisheye190' || file.projection === 'fisheye')
        ? 'fisheye190'
        : '180_sbs';
      this.applyVrProjectionUVs(this.vrProjectionMode);

      // 1. スプライトパラメータを計算して保持
      this.updateSpriteParams(file);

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
        const targetFov = this.isDistortionCorrected ? this.correctedFov : this.defaultFov;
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

    setFov(fov) {
      const cam = this.getActiveCamera();
      if (!cam) return;
      const clamped = Math.max(this.minFov, Math.min(this.maxFov, Number(fov) || this.defaultFov));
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
      const targetFov = this.isDistortionCorrected ? this.correctedFov : this.defaultFov;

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
          const dragPane = this.doubleAngle ? this.activePane : 'left';
          if (this.paneTrack[dragPane] && this.paneTrack[dragPane].enabled) {
            this.paneRuntime[dragPane].pauseUntil = performance.now() + 1000;
            this.paneRuntime[dragPane].targetAngles = null;
            this.paneRuntime[dragPane].targetFov = null;
            this.paneRuntime[dragPane].targetDist = null;
          }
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
      // 5px以内の移動（純粋な左クリック）の場合のみ再生/一時停止
      if (!this.mouseMoved && (dx * dx + dy * dy <= 25)) {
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
    onRecenter() {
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
      } else if (this.paneTrack[this.activePane] && this.paneTrack[this.activePane].enabled) {
        // 追従モード有効時の通常ホイール操作：各追従モードのズーム率を変更し滑らかかつ高レスポンスに補間
        event.preventDefault();
        event.stopPropagation();
        ctrl.enableZoom = false;

        const pane = this.activePane;
        const cfg = this.paneTrack[pane];
        const rt = this.paneRuntime && this.paneRuntime[pane];
        const bounds = getPartRatioBounds(cfg.targetType);
        const currentRatio = Number(cfg.targetRatio);
        const baseRatio = Number.isFinite(currentRatio) ? currentRatio : bounds.min;
        const step = 0.05;
        const rawNext = event.deltaY < 0 ? baseRatio + step : baseRatio - step;
        const nextRatio = Math.round(Math.min(bounds.max, Math.max(bounds.min, rawNext)) * 100) / 100;

        if (nextRatio !== baseRatio) {
          const ratioScale = nextRatio / Math.max(0.05, baseRatio);
          cfg.targetRatio = nextRatio;
          this.syncRatioToTypeField(cfg, cfg.targetType, nextRatio);
          this.savePartZoomRatios();

          const refFov = (rt && typeof rt.targetFov === 'number') ? rt.targetFov : cam.fov;
          let nextTargetDist = null;
          let nextTargetFov = refFov;

          if (this.isDistortionCorrected) {
            const baseFov = Math.max(this.minFov, Math.min(this.maxFov, Number(this.correctedFov) || 50));
            const baseTan = Math.tan((baseFov * Math.PI) / 360);
            const liveTan = Math.tan((refFov * Math.PI) / 360);
            const curDist = (rt && typeof rt.targetDist === 'number')
              ? rt.targetDist
              : cam.position.distanceTo(ctrl.target);
            const minD = Math.max(10, Number(this.tuningMinDist) || 10);
            const maxD = Math.max(minD + 10, Number(this.tuningMaxDist) || 1200);

            const curFovZoom = baseTan / Math.max(1e-4, liveTan);
            const curDistZoom = 1100 / (1000 + Math.max(10, curDist));
            const curTotalZoom = curFovZoom * curDistZoom;
            const targetTotalZoom = curTotalZoom * ratioScale;

            const maxDistZoom = 1100 / (1000 + minD);
            const minDistZoom = 1100 / (1000 + maxD);

            if (targetTotalZoom >= minDistZoom && targetTotalZoom <= maxDistZoom) {
              nextTargetDist = Math.max(minD, Math.min(maxD, 1100 / targetTotalZoom - 1000));
              nextTargetFov = baseFov;
            } else if (targetTotalZoom > maxDistZoom) {
              nextTargetDist = minD;
              const neededFovZoom = targetTotalZoom / maxDistZoom;
              const desiredTan = baseTan / Math.max(1e-4, neededFovZoom);
              nextTargetFov = Math.max(this.minFov, Math.min(this.maxFov, (2 * Math.atan(desiredTan) * 180) / Math.PI));
            } else {
              nextTargetDist = maxD;
              const neededFovZoom = targetTotalZoom / minDistZoom;
              const desiredTan = baseTan / Math.max(1e-4, neededFovZoom);
              nextTargetFov = Math.max(this.minFov, Math.min(this.maxFov, (2 * Math.atan(desiredTan) * 180) / Math.PI));
            }
          } else {
            const liveTan = Math.tan((refFov * Math.PI) / 360);
            const desiredTan = liveTan / ratioScale;
            nextTargetFov = Math.max(this.minFov, Math.min(this.maxFov, (2 * Math.atan(desiredTan) * 180) / Math.PI));
          }

          if (rt) {
            if (typeof rt.smoothHeight === 'number') {
              rt.smoothHeight *= ratioScale;
            }
            rt.targetDist = nextTargetDist;
            rt.targetFov = nextTargetFov;
            rt.zoomTriggerCount = 0;
            rt.wheelZoomBoostUntil = performance.now() + 320;
          }
          this.needsUpdate = true;
        }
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
      if (isVideoPlaying || this.needsUpdate) {
        if (this.isAnyPaneTracking) {
          this.applyFaceTrackingStep();
        }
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
          // 1. 広角(FOV 85°以上)の検出パスを本描画前に取得（ダブルアングル時は左右交互に実行）
          const wideCaptureCtx = ((this.isAnyPaneTracking && isVideoPlaying) || (this.isPoseDebug && (isVideoPlaying || this.needsUpdate)))
            ? this.captureWideFovForDetection(w, h)
            : null;

          if (this.doubleAngle && this.vr.cameraRight) {
            const splitterW = 10;
            const leftW = Math.max(1, Math.floor((w * this.doubleAngleLeftRatio) / 100 - splitterW / 2));
            const rightX = Math.min(w - 1, leftW + splitterW);
            const rightW = Math.max(1, w - rightX);

            this.vr.renderer.setScissorTest(true);
            this.vr.renderer.setScissor(0, 0, w, h);
            this.vr.renderer.setViewport(0, 0, w, h);
            this.vr.renderer.clear();

            // 左ビューポート
            this.vr.renderer.setViewport(0, 0, leftW, h);
            this.vr.renderer.setScissor(0, 0, leftW, h);
            const leftAspect = leftW / h;
            if (Math.abs(this.vr.camera.aspect - leftAspect) > 1e-4) {
              this.vr.camera.aspect = leftAspect;
              this.vr.camera.updateProjectionMatrix();
            }
            this.vr.renderer.render(this.vr.scene, this.vr.camera);

            // 右ビューポート
            this.vr.renderer.setViewport(rightX, 0, rightW, h);
            this.vr.renderer.setScissor(rightX, 0, rightW, h);
            const rightAspect = rightW / h;
            if (Math.abs(this.vr.cameraRight.aspect - rightAspect) > 1e-4) {
              this.vr.cameraRight.aspect = rightAspect;
              this.vr.cameraRight.updateProjectionMatrix();
            }
            this.vr.renderer.render(this.vr.scene, this.vr.cameraRight);

            this.vr.renderer.setScissorTest(false);

            // 2. 本描画完了後、広角検出＋実ビューポートROIトラッカーを実行
            if (wideCaptureCtx) {
              if (wideCaptureCtx.pane === 'right') {
                this.runFaceOrBustDetection(wideCaptureCtx, rightX, rightW, h);
              } else {
                this.runFaceOrBustDetection(wideCaptureCtx, 0, leftW, h);
              }
            }
            if (this.isPoseDebug) {
              this.drawPoseDebugOverlay(w, h, leftW, rightX, rightW);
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

            if (wideCaptureCtx) {
              this.runFaceOrBustDetection(wideCaptureCtx, 0, w, h);
            }
            if (this.isPoseDebug) {
              this.drawPoseDebugOverlay(w, h, w, 0, 0);
            }
          }
        }
        this.needsUpdate = false; // 操作が終わったらfalseに戻す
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
  padding: 40px 20px 20px;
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
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.left-controls, .right-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ctrl-btn {
  background: transparent; /* 背景をスッキリさせる */
  color: white;
  border: none; /* 枠線を消してモダンに */
  padding: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.1s ease, color 0.2s;
}
.ctrl-btn.is-active {
  color: #00e5ff; /* アクティブ時はシアンブルー */
  transform: scale(1.1); /* 少しだけ大きくする */
  transition: all 0.2s ease;
}

.ctrl-btn.is-active .mode-badge {
  border-color: #00e5ff;
}

.ctrl-btn:hover {
  background: rgba(255, 255, 255, 0.15);
  border-radius: 4px;
}


.time-display {
  font-size: 13px;
  font-family: monospace;
  white-space: nowrap;
  flex-shrink: 0;
}

/* ボリュームバーを少しスリムに */
.volume-bar {
  width: 68px;
  height: 4px;
  cursor: pointer;
  accent-color: #00e5ff; /* スライダーの色も合わせる */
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
  top: 10px;
  right: 66px;
  z-index: 120;
  width: 328px;
  max-width: calc(100% - 76px);
  max-height: calc(100% - 86px);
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

.face-tuning-section {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid rgba(148, 163, 184, 0.18);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tuning-switch-row {
  margin-bottom: 0;
}

.tuning-seg-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tuning-sub-caption {
  font-size: 10.5px;
  color: #94a3b8;
  font-weight: 600;
}

.tuning-seg-group {
  display: grid;
  gap: 4px;
  background: rgba(9, 14, 21, 0.42);
  border: 1px solid rgba(51, 65, 85, 0.7);
  border-radius: 7px;
  padding: 3px;
}

.tuning-seg-2 {
  grid-template-columns: repeat(2, 1fr);
}

.tuning-seg-4 {
  grid-template-columns: repeat(4, 1fr);
}

.tuning-seg-5 {
  grid-template-columns: repeat(5, 1fr);
}

.tuning-seg-6 {
  grid-template-columns: repeat(3, 1fr);
}

.tuning-seg-7 {
  grid-template-columns: repeat(4, 1fr);
}

.tuning-seg-8 {
  grid-template-columns: repeat(4, 1fr);
}

.tuning-seg-group .face-mini-btn {
  border-color: transparent;
  background: transparent;
  padding: 4px 6px;
  text-align: center;
}

.tuning-seg-group .face-mini-btn:hover:not(.is-active) {
  background: rgba(255, 255, 255, 0.06);
  color: #e2e8f0;
}

.tuning-target-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 5px 4px !important;
  font-size: 10px !important;
}

.tuning-target-icon {
  font-size: 24px;
  line-height: 1;
}

.tuning-target-svg {
  display: block;
  width: 24px;
  height: 24px;
}

.tuning-subcard {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(148, 163, 184, 0.14);
  border-radius: 8px;
  padding: 8px 9px;
}

.face-tuning-toggles {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  flex-wrap: wrap;
}

.face-mini-btn {
  background: rgba(30, 41, 59, 0.9);
  border: 1px solid #334155;
  border-radius: 5px;
  color: #94a3b8;
  font-size: 10.5px;
  font-weight: 600;
  padding: 3px 7px;
  cursor: pointer;
  outline: none;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.face-mini-btn:hover:not(.is-active) {
  border-color: #475569;
  color: #e2e8f0;
}

.face-mini-btn.is-active {
  background: linear-gradient(135deg, #0ea5e9, #0284c7);
  border-color: #38bdf8;
  color: #ffffff;
  box-shadow: 0 1px 6px rgba(14, 165, 233, 0.35);
}

.face-ratio-hints {
  display: flex;
  justify-content: space-between;
  font-size: 9.5px;
  color: #64748b;
  margin-top: 2px;
}

.person-lock-bar {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 1500;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 5px;
  max-width: calc(100% - 180px);
  padding: 4px 7px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.45);
  backdrop-filter: blur(6px);
  pointer-events: auto;
}

.person-lock-label {
  font-size: 10px;
  font-weight: 700;
  color: #cbd5e1;
  letter-spacing: 0.02em;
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

.person-lock-btn {
  width: 36px;
  height: 36px;
  padding: 0;
  border-radius: 999px;
  border: 2px solid rgba(148, 163, 184, 0.55);
  overflow: hidden;
  background: #0f172a;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.person-lock-btn:hover {
  transform: scale(1.12);
  border-color: #38bdf8;
}

.person-lock-btn.is-active {
  border-color: #f43f5e;
  box-shadow: 0 0 0 2px rgba(244, 63, 94, 0.45);
}

.person-lock-btn.is-cast.is-active,
.person-lock-btn.is-cast-match {
  border-color: #22c55e;
  box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.5);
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

.person-lock-clear {
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.4);
  background: rgba(30, 41, 59, 0.9);
  color: #e2e8f0;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.person-lock-clear:hover {
  background: rgba(239, 68, 68, 0.85);
  border-color: #f87171;
  color: #fff;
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
  background: #0f172a;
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
</style>