<template>
  <div class="modal is-active">
    <GlobalEvents
      :filter="e => !['INPUT', 'TEXTAREA'].includes(e.target.tagName)"
      @keyup.esc="close"
      @keydown.left="handleLeftArrow"
      @keydown.right="handleRightArrow"
      @keydown.o="prevActor"
      @keydown.p="nextActor"
      @keydown.g="toggleGallery"
    />

    <div class="modal-background" @click="close"></div>

    <div class="modal-card actor-collection-modal">
      <section class="modal-card-body">
        <splitpanes
          class="default-theme"
          style="flex: 1; min-height: 0; height: 100%;"
          :gutter-size="10"
          :min-pane-size="25"
          :max-pane-size="100"
          ref="splitpanesRef"
        >
          <!-- 左ペイン: ギャラリー兼プレイヤー (下段タブ切替) -->
          <pane :min-size="25" :max-size="100" :size="hideRightPane ? 100 : 60">
            <div class="left-pane-inner">
              <!-- メイン表示エリア -->
              <div class="left-pane-stage">
                <!-- Gallery ビュー -->
                <div v-show="activeMedia === 0" class="gallery-wrapper">
                    <div class="gallery-toolbar">
                      <div class="gallery-mode-pills" v-if="selectedScene">
                        <button
                          type="button"
                          class="gallery-mode-btn"
                          :class="{ 'is-active': galleryMode === 'scene' }"
                          @click="setGalleryMode('scene')"
                        >
                          Scene ({{ selectedSceneImages.length }})
                        </button>
                        <button
                          v-if="!isUnassignedActor"
                          type="button"
                          class="gallery-mode-btn"
                          :class="{ 'is-active': galleryMode === 'actor' }"
                          @click="setGalleryMode('actor')"
                        >
                          Actor ({{ actorImages.length }})
                        </button>
                        <button
                          v-if="!isUnassignedActor"
                          type="button"
                          class="gallery-mode-btn"
                          :class="{ 'is-active': galleryMode === 'all' }"
                          @click="setGalleryMode('all')"
                        >
                          All ({{ allGalleryImages.length }})
                        </button>
                      </div>
                      <div v-else></div>
                      <span v-if="galleryImages.length > 0" class="gallery-counter">
                        {{ carouselSlide + 1 }} / {{ galleryImages.length }}
                      </span>
                    </div>

                    <div v-if="galleryImages.length > 0" class="gallery-stage" @wheel.prevent="onGalleryWheel">
                      <button
                        type="button"
                        class="gallery-stage-nav is-left"
                        :disabled="carouselSlide <= 0"
                        @click="handleLeftArrow"
                        title="Previous image"
                      >
                        &#10094;
                      </button>
                      <img
                        :key="`main-${actor ? actor.id : 0}-${galleryMode}-${carouselSlide}-${galleryImages[carouselSlide] || ''}`"
                        :src="getImageURL(galleryImages[carouselSlide], '700x')"
                        class="gallery-main-img"
                        fetchpriority="high"
                        decoding="async"
                        alt="Gallery Image"
                      />
                      <button
                        type="button"
                        class="gallery-stage-nav is-right"
                        :disabled="carouselSlide >= galleryImages.length - 1"
                        @click="handleRightArrow"
                        title="Next image"
                      >
                        &#10095;
                      </button>

                      <!-- 右側縦並びアイコンドック (Set Main / Set Face / Delete) -->
                      <div v-if="currentGalleryImageUrl && !isUnassignedActor" class="gallery-edge-dock">
                        <button
                          type="button"
                          class="gallery-dock-btn"
                          :class="{ 'is-active': actor && actor.image_url === currentGalleryImageUrl }"
                          :disabled="galleryActionBusy"
                          @click.stop="setGalleryMainImage()"
                          title="Set as Main Image"
                        >
                          <b-icon pack="mdi" icon="account-box" size="is-small" />
                        </button>
                        <button
                          type="button"
                          class="gallery-dock-btn"
                          :class="{ 'is-active': actor && actor.face_image_url === currentGalleryImageUrl }"
                          :disabled="galleryActionBusy"
                          @click.stop="setGalleryFaceImage()"
                          title="Set as Face Image"
                        >
                          <b-icon pack="mdi" icon="face-recognition" size="is-small" />
                        </button>
                        <button
                          type="button"
                          class="gallery-dock-btn is-danger"
                          :disabled="galleryActionBusy || !canDeleteCurrentGalleryImage"
                          @click.stop="deleteGalleryImage()"
                          :title="canDeleteCurrentGalleryImage ? 'Delete from Actor images' : 'Actor画像一覧に登録されていない画像は削除できません'"
                        >
                          <b-icon pack="mdi" icon="delete-outline" size="is-small" />
                        </button>
                      </div>
                    </div>
                    <div v-else class="gallery-stage is-empty">
                      <span class="has-text-grey-light">No gallery images available.</span>
                    </div>

                    <div v-if="galleryImages.length > 0" class="gallery-thumbs" ref="galleryThumbsRef">
                      <template v-if="galleryThumbsReady">
                        <div
                          v-for="(imgUrl, i) in galleryImages"
                          :key="`${imgUrl}-${i}`"
                          class="gallery-thumb-item"
                          :class="{ 'is-active': carouselSlide === i }"
                          @click="selectGallerySlide(i)"
                        >
                          <img
                            :src="getIndicatorURL(i)"
                            loading="lazy"
                            decoding="async"
                            alt="Thumb"
                            @error="$event.target.src = '/ui/images/blank_female_profile.png'"
                          />
                        </div>
                      </template>
                    </div>
                  </div>

                <!-- Player / NewPlayer / FunPlayer ビュー -->
                <div v-show="activeMedia === 1 || activeMedia === 2 || activeMedia === 3" class="player-tab-panel">
                  <div class="player-container">
                    <div class="player-slot">
                      <Vr180Player
                        v-if="activeMedia === 1 && currentPlayingFile"
                        ref="vrPlayer"
                        :file="currentPlayingFile"
                        :double-angle="isDoubleAngle"
                        :double-angle-left-ratio.sync="doubleAngleLeftRatio"
                        :actor-cup-size="currentActorCupSize"
                        :cast-actors="currentPlayingSceneCast"
                        @time-update="onPlayerTimeUpdate"
                        @ended="onPlayerEnded"
                      />
                      <NewVr180Player
                        v-else-if="activeMedia === 2 && currentPlayingFile"
                        ref="newVrPlayer"
                        :file="currentPlayingFile"
                        :double-angle="isDoubleAngle"
                        :double-angle-left-ratio.sync="doubleAngleLeftRatio"
                        :actor-cup-size="currentActorCupSize"
                        :cast-actors="currentPlayingSceneCast"
                        @time-update="onPlayerTimeUpdate"
                        @ended="onPlayerEnded"
                      />
                      <FunVr180Player
                        v-else-if="activeMedia === 3 && currentPlayingFile"
                        ref="funVrPlayer"
                        :file="currentPlayingFile"
                        :double-angle="isDoubleAngle"
                        :double-angle-left-ratio.sync="doubleAngleLeftRatio"
                        :actor-cup-size="currentActorCupSize"
                        :cast-actors="currentPlayingSceneCast"
                        @time-update="onPlayerTimeUpdate"
                        @ended="onPlayerEnded"
                      />
                      <div v-else class="player-empty-state">
                        <b-icon pack="mdi" icon="play-circle-outline" size="is-large" class="mb-2" />
                        <span>Select a video file from the right list to play.</span>
                      </div>
                    </div>
                  </div>
                  <div v-if="currentPlayingScene" class="player-footer-bar">
                    <span class="player-scene-title is-size-7 has-text-grey-light" :title="currentPlayingScene.title">
                      {{ currentPlayingScene.title }}
                    </span>
                    <div class="player-footer-right">
                      <span v-if="isPlayAllActive" class="tag is-info is-light is-small">
                        すべて再生中
                      </span>
                      <div class="player-file-switcher">
                        <button
                          v-for="(f, idx) in getVideoFiles(currentPlayingScene)"
                          :key="f.id"
                          class="button is-small"
                          :class="[
                            f.has_thumbnail ? 'is-success' : 'is-danger',
                            currentPlayingFile && currentPlayingFile.id === f.id ? 'is-current-file' : 'is-outlined'
                          ]"
                          :title="f.filename"
                          @click="playFile(currentPlayingScene, f)"
                        >
                          {{ idx + 1 }}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 下段タブスイッチャー (左: 再生中ファイル / 中央: Gallery・Player / 右: ダブルアングル・Hide Detail) -->
              <div class="media-switcher-bar">
                <div class="media-switcher-left">
                  <span v-if="currentPlayingFile" class="tag player-playing-tag" :title="currentPlayingFile.filename">
                    <b-icon pack="mdi" icon="play" size="is-small" class="mr-1" />
                    <span class="player-playing-text">{{ currentPlayingFile.filename }}</span>
                  </span>
                </div>
                <div class="media-switcher-group">
                  <button
                    type="button"
                    class="media-switch-btn"
                    :class="{ 'is-active': activeMedia === 0 }"
                    @click="activeMedia = 0"
                  >
                    <b-icon pack="mdi" icon="image-multiple" size="is-small" />
                    <span>Gallery</span>
                    <span v-if="galleryImages.length > 0" class="media-count-badge">
                      {{ galleryImages.length }}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="media-switch-btn"
                    :class="{ 'is-active': activeMedia === 1 }"
                    @click="activeMedia = 1"
                  >
                    <b-icon pack="mdi" icon="play-circle-outline" size="is-small" />
                    <span>Player</span>
                    <span v-if="currentPlayingFile" class="media-playing-dot" title="Playing"></span>
                  </button>
                  <button
                    type="button"
                    class="media-switch-btn"
                    :class="{ 'is-active': activeMedia === 2 }"
                    @click="activeMedia = 2"
                  >
                    <b-icon pack="mdi" icon="motion-play-outline" size="is-small" />
                    <span>NewPlayer</span>
                    <span v-if="currentPlayingFile && activeMedia === 2" class="media-playing-dot" title="Playing"></span>
                  </button>
                  <button
                    type="button"
                    class="media-switch-btn"
                    :class="{ 'is-active': activeMedia === 3 }"
                    @click="activeMedia = 3"
                  >
                    <b-icon pack="mdi" icon="play-speed" size="is-small" />
                    <span>FunPlayer</span>
                    <span v-if="currentPlayingFile && activeMedia === 3" class="media-playing-dot" title="Playing"></span>
                  </button>
                </div>
                <div class="media-switcher-right">
                  <div v-if="isDoubleAngle" class="double-angle-ratio-group">
                    <button
                      type="button"
                      class="detail-toggle-btn double-angle-ratio-btn"
                      :class="{ 'is-active': Math.abs(doubleAngleLeftRatio - 30) < 0.5 }"
                      title="左右比率を 30:70 に設定"
                      @click="doubleAngleLeftRatio = 30"
                    >
                      30:70
                    </button>
                    <button
                      type="button"
                      class="detail-toggle-btn double-angle-ratio-btn"
                      :class="{ 'is-active': Math.abs(doubleAngleLeftRatio - 50) < 0.5 }"
                      title="左右比率を 50:50 に設定"
                      @click="doubleAngleLeftRatio = 50"
                    >
                      50:50
                    </button>
                  </div>
                  <button
                    type="button"
                    class="detail-toggle-btn double-angle-btn"
                    :class="{ 'is-active': isDoubleAngle }"
                    :title="isDoubleAngle ? 'シングル表示に戻す' : '左右2画面で別アングルを同時再生'"
                    @click="toggleDoubleAngle"
                  >
                    <b-icon pack="mdi" icon="view-split-vertical" size="is-small" />
                    <span>ダブルアングル</span>
                  </button>
                  <button
                    type="button"
                    class="detail-toggle-btn"
                    :class="{ 'is-collapsed': hideRightPane }"
                    :title="hideRightPane ? '詳細ペインを表示' : '詳細ペインを隠す'"
                    @click="hideRightPane = !hideRightPane"
                  >
                    <b-icon pack="mdi" :icon="hideRightPane ? 'chevron-left' : 'chevron-right'" size="is-small" />
                    <span>{{ hideRightPane ? 'Show Detail' : 'Hide Detail' }}</span>
                  </button>
                </div>
              </div>
            </div>
          </pane>

          <!-- 右ペイン: Actor 情報 + シーンごとの作品・動画ファイル一覧 -->
          <pane v-if="!hideRightPane" :min-size="25" :max-size="75" :size="40">
            <div class="right-pane-inner">
              <!-- Actor ヘッダ (スクロール時は縮小表示、ホバー時はオーバーレイ展開) -->
              <div
                class="actor-header-slot"
                :style="actorHeaderSlotStyle"
              >
                <div
                  ref="actorHeader"
                  class="actor-header"
                  :class="{
                    'is-compact': isActorHeaderCompact,
                    'is-header-overlay': isActorHeaderOverlay
                  }"
                  @mouseenter="onActorHeaderMouseEnter"
                  @mouseleave="onActorHeaderMouseLeave"
                >
                  <div class="actor-header-layout">
                    <div class="actor-avatar-wrapper" v-if="actor.face_image_url || actor.image_url">
                      <img
                        :src="getImageURL(actor.face_image_url || actor.image_url, '300,fit')"
                        class="actor-avatar"
                        alt="Actor"
                        @mouseover="showActorImageTooltip = true"
                        @mouseout="showActorImageTooltip = false"
                      />
                      <div v-if="showActorImageTooltip && actor.image_url" class="actor-hover-tooltip">
                        <img :src="getImageURL(actor.image_url, '700,fit')" alt="Actor Image" />
                      </div>
                    </div>
                    <div class="actor-header-main">
                      <div class="actor-title-row">
                        <div class="actor-name-wrap">
                          <span class="actor-name" :title="actor.name">{{ actor.name }}</span>
                          <span v-if="actor.furigana" class="actor-furigana" :title="actor.furigana">({{ actor.furigana }})</span>
                        </div>
                        <div v-if="!isUnassignedActor" class="actor-top-right">
                          <div class="overall-rating-pill">
                            <span class="overall-label">総合</span>
                            <star-rating
                              :key="`${actor.id}-overall`"
                              :rating="actor.star_rating || 0"
                              read-only
                              :increment="0.1"
                              :star-size="16"
                              :show-rating="true"
                              active-color="#f43f5e"
                            />
                          </div>
                          <div class="actor-fav-btns">
                            <actor-favourite-button :actor="actor" />
                            <actor-watchlist-button :actor="actor" />
                            <actor-edit-button :actor="actor" />
                            <actor-edit-image-button :actor="actor" />
                            <button
                              type="button"
                              class="button is-small is-dark"
                              title="他の女優をこの女優へ統合（マージ）"
                              @click="showMergeModal = true"
                            >
                              <b-icon pack="mdi" icon="account-convert" size="is-small" />
                            </button>
                            <button
                              type="button"
                              class="button is-small is-dark actor-delete-btn"
                              title="このActorを削除"
                              @click="deleteCurrentActor"
                            >
                              <b-icon pack="mdi" icon="delete-outline" size="is-small" />
                            </button>
                          </div>
                        </div>
                      </div>

                      <div class="actor-stats-row">
                        <span class="actor-stat-pill">作品数: {{ totalActorSceneCount }}本</span>
                        <span class="actor-stat-pill">お気に入り: {{ favouriteSceneCount }}本</span>
                        <template v-if="!isUnassignedActor">
                          <span class="actor-stat-pill actor-body-pill">
                            <span class="actor-cup-letter">{{ actor.cup_size || '-' }}</span>
                            <span class="actor-cup-suffix">カップ</span>
                            <span class="actor-body-sizes">
                              B{{ actor.band_size > 0 ? actor.band_size : '-' }} -
                              W{{ actor.waist_size > 0 ? actor.waist_size : '-' }} -
                              H{{ actor.hip_size > 0 ? actor.hip_size : '-' }} -
                              T{{ actor.height > 0 ? actor.height : '-' }}
                            </span>
                          </span>
                          <button
                            type="button"
                            class="button is-small is-dark actor-enrich-btn"
                            :class="{ 'is-loading': enrichingActor }"
                            title="DMM API + JAVDatabase 等からカップ・3サイズ等を補完"
                            @click="enrichCurrentActor"
                          >
                            <b-icon pack="mdi" icon="auto-fix" size="is-small" />
                          </button>
                          <button
                            type="button"
                            class="button is-small is-dark actor-enrich-btn"
                            :class="{ 'is-info': editingBodySizes }"
                            title="カップ・3サイズ・身長を手動編集"
                            @click="toggleBodySizeEditor"
                          >
                            <b-icon pack="mdi" icon="pencil" size="is-small" />
                          </button>
                        </template>
                      </div>

                      <div v-if="!isUnassignedActor && editingBodySizes" class="actor-body-edit-row">
                        <label class="body-edit-field">
                          <span>カップ</span>
                          <input
                            v-model.trim="bodyForm.cup_size"
                            type="text"
                            maxlength="4"
                            placeholder="例: F"
                            class="body-edit-input is-cup"
                            @keyup.enter="saveBodySizes"
                          />
                        </label>
                        <label class="body-edit-field">
                          <span>B</span>
                          <input
                            v-model.number="bodyForm.band_size"
                            type="number"
                            min="0"
                            max="250"
                            placeholder="cm"
                            class="body-edit-input"
                            @keyup.enter="saveBodySizes"
                          />
                        </label>
                        <label class="body-edit-field">
                          <span>W</span>
                          <input
                            v-model.number="bodyForm.waist_size"
                            type="number"
                            min="0"
                            max="250"
                            placeholder="cm"
                            class="body-edit-input"
                            @keyup.enter="saveBodySizes"
                          />
                        </label>
                        <label class="body-edit-field">
                          <span>H</span>
                          <input
                            v-model.number="bodyForm.hip_size"
                            type="number"
                            min="0"
                            max="250"
                            placeholder="cm"
                            class="body-edit-input"
                            @keyup.enter="saveBodySizes"
                          />
                        </label>
                        <label class="body-edit-field">
                          <span>T</span>
                          <input
                            v-model.number="bodyForm.height"
                            type="number"
                            min="0"
                            max="250"
                            placeholder="cm"
                            class="body-edit-input"
                            @keyup.enter="saveBodySizes"
                          />
                        </label>
                        <button
                          type="button"
                          class="button is-small is-info"
                          :class="{ 'is-loading': savingBodySizes }"
                          :disabled="savingBodySizes"
                          @click="saveBodySizes"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          class="button is-small is-dark"
                          :disabled="savingBodySizes"
                          @click="editingBodySizes = false"
                        >
                          キャンセル
                        </button>
                      </div>

                      <div
                        v-if="!isUnassignedActor"
                        class="actor-rating-genres-collapse"
                        :class="{ 'is-collapsed': isActorHeaderCompact }"
                      >
                        <ActorRatingAndGenres
                          :actor="actor"
                          compact
                          dark
                          exclude-overall
                          grid2x2
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- シーン・ファイル一覧 -->
              <div ref="scenesScrollRef" class="scenes-scroll" @scroll.passive="onScenesScroll">

                <!-- ツールバー -->
                <div class="scenes-toolbar">
                  <div class="is-flex is-align-items-center" style="gap: 0.5rem;">
                    <span class="tag is-info is-light">
                      Scenes: {{ filteredScenes.length }} / {{ detailedScenes.length }}
                    </span>
                    <span class="tag is-success is-light">
                      Videos: {{ totalVideoCount }}
                    </span>
                  </div>
                  <div class="is-flex is-align-items-center" style="gap: 0.5rem;">
                    <b-switch v-model="onlyWithVideos" size="is-small">
                      Videos only
                    </b-switch>
                    <button class="button is-small is-light" @click="setAllExpanded(true)">Expand all</button>
                    <button class="button is-small is-light" @click="setAllExpanded(false)">Collapse all</button>
                  </div>
                </div>
                <div v-if="sceneTotalPages > 1" class="scene-pagination-bar">
                  <button
                    type="button"
                    class="scene-page-btn"
                    :disabled="sceneCurrentPage <= 1 || loadingScenes"
                    @click="goToScenePage(sceneCurrentPage - 1)"
                  >
                    前へ
                  </button>
                  <button
                    v-for="p in scenePageButtons"
                    :key="`top-p-${p}`"
                    type="button"
                    class="scene-page-btn"
                    :class="{ 'is-active': p === sceneCurrentPage }"
                    :disabled="loadingScenes"
                    @click="goToScenePage(p)"
                  >
                    {{ p }}
                  </button>
                  <button
                    type="button"
                    class="scene-page-btn"
                    :disabled="sceneCurrentPage >= sceneTotalPages || loadingScenes"
                    @click="goToScenePage(sceneCurrentPage + 1)"
                  >
                    次へ
                  </button>
                  <span class="scene-page-info">{{ scenePageRangeLabel }}</span>
                </div>

                <div v-if="loadingScenes" class="has-text-centered py-5">
                  <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-medium"></b-icon>
                  <p class="is-size-7 has-text-grey mt-2">Loading scenes and files...</p>
                </div>

                <div v-else-if="filteredScenes.length === 0" class="has-text-centered has-text-grey py-5">
                  No matching scenes found.
                </div>

                <template v-else>
                <div
                  v-for="scene in filteredScenes"
                  :key="scene.id"
                  class="scene-group-card"
                  :class="{ 'is-selected': selectedScene && selectedScene.id === scene.id }"
                >
                  <!-- シーンヘッダ (添付画像レイアウト) -->
                  <div class="scene-group-header" @click="toggleSceneExpand(scene)">
                    <div class="scene-header-left-col">
                      <div class="scene-header-thumb-wrap" @click.stop="selectSceneGallery(scene)">
                        <img
                          v-if="scene.cover_url"
                          :src="getImageURL(scene.cover_url, '300,fit')"
                          class="scene-header-cover"
                          alt="Cover"
                        />
                        <div v-else class="scene-header-cover-placeholder">
                          <b-icon pack="mdi" icon="filmstrip" size="is-medium" />
                        </div>
                      </div>

                      <div class="spec-badges" v-if="getPrimaryVideo(scene)">
                        <span v-if="formatResolutionBadge(getPrimaryVideo(scene))" class="spec-badge is-res">
                          {{ formatResolutionBadge(getPrimaryVideo(scene)) }}
                        </span>
                        <span v-if="getPrimaryVideo(scene).video_codec_name" class="spec-badge is-codec">
                          {{ formatCodecBadge(getPrimaryVideo(scene).video_codec_name) }}
                        </span>
                        <span v-if="getPrimaryVideo(scene).projection" class="spec-badge is-proj">
                          {{ formatProjectionBadge(getPrimaryVideo(scene).projection) }}
                        </span>
                      </div>

                      <div class="scene-overall-row" @click.stop>
                        <span class="scene-overall-text">総合</span>
                        <star-rating
                          :key="`${scene.id}-scene-overall`"
                          :rating="calcSceneOverall(scene)"
                          read-only
                          :increment="0.1"
                          :star-size="14"
                          :show-rating="true"
                          active-color="#f43f5e"
                        />
                      </div>

                      <div
                        v-if="getSceneCastActors(scene).length > 1"
                        class="scene-cast-faces"
                        @click.stop
                      >
                        <button
                          v-for="castActor in getSceneCastActors(scene)"
                          :key="`${scene.id}-cast-${castActor.id}`"
                          type="button"
                          class="scene-cast-face-btn"
                          :class="{ 'is-current': actor && castActor.id === actor.id }"
                          :title="castActor.name"
                          @mouseenter="showCastHoverPreview($event, castActor)"
                          @mouseleave="hideCastHoverPreview"
                          @click="openCastActor(castActor)"
                        >
                          <img
                            :src="getImageURL(castActor.face_image_url || castActor.image_url, '200,fit')"
                            :alt="castActor.name"
                            class="scene-cast-face-img"
                            loading="lazy"
                          />
                        </button>
                      </div>
                    </div>

                    <div class="scene-header-right-col">
                      <div class="scene-header-top-row">
                        <div class="scene-header-title" :title="scene.title">{{ scene.title }}</div>
                        <div class="scene-header-date-id">
                          <div v-if="scene.release_date && scene.release_date !== '0001-01-01T00:00:00Z'">
                            {{ format(parseISO(scene.release_date), 'yyyy-MM-dd') }}
                          </div>
                          <div>{{ scene.scene_id || scene.site }}</div>
                        </div>
                      </div>

                      <div @click.stop>
                        <SceneRatings :item="scene" dark :star-size="14" grid2x2 show-genres />
                      </div>

                      <div class="scene-header-bottom-row">
                        <div class="scene-header-actions-bar" @click.stop>
                          <favourite-button :item="scene" />
                          <edit-button :item="scene" />
                          <delete-button :item="scene" @deleted="onSceneDeleted(scene)" />
                          <button
                            class="scene-icon-btn"
                            title="Show scene gallery"
                            @click="selectSceneGallery(scene)"
                          >
                            <b-icon pack="mdi" icon="image-multiple" size="is-small" />
                          </button>
                          <button
                            class="scene-icon-btn"
                            title="Open Scene Details"
                            @click="openSceneDetails(scene)"
                          >
                            <b-icon pack="mdi" icon="open-in-new" size="is-small" />
                          </button>
                          <button
                            v-if="getVideoFiles(scene).length > 0"
                            class="play-all-btn"
                            :class="{ 'is-active': isPlayAllActive && currentPlayingScene && currentPlayingScene.id === scene.id }"
                            @click="playAllScene(scene)"
                          >
                            <b-icon pack="fas" icon="play" size="is-small" />
                            <span>プレイ All</span>
                          </button>
                          <button
                            class="scene-icon-btn"
                            :title="isSceneExpanded(scene.id) ? 'Collapse' : 'Expand'"
                            @click="toggleSceneExpand(scene)"
                          >
                            <b-icon
                              pack="mdi"
                              :icon="isSceneExpanded(scene.id) ? 'chevron-up' : 'chevron-down'"
                              size="is-small"
                            />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- シーン内ファイルリスト (テーブル風レイアウト + 抜粋サムネイル + 操作ボタン) -->
                  <div v-show="isSceneExpanded(scene.id)" class="scene-files-body">
                    <div
                      v-if="!scene.file || scene.file.length === 0"
                      class="is-size-7 has-text-grey-light px-3 py-3"
                    >
                      No files linked to this scene.
                    </div>

                    <template v-else>
                      <div class="file-table-header">
                        <div class="col-play"></div>
                        <div class="col-name">ファイル名</div>
                        <div class="col-duration">再生時間</div>
                        <div class="col-size">容量</div>
                        <div class="col-actions-head">操作</div>
                      </div>

                      <div
                        class="file-table-row"
                        v-for="f in sortedFiles(scene)"
                        :key="f.id"
                        :class="{ 'is-playing': currentPlayingFile && currentPlayingFile.id === f.id }"
                      >
                        <div class="file-row-main">
                          <div class="col-play">
                            <button
                              rounded
                              class="button is-success is-small"
                              @click="playFile(scene, f)"
                              v-show="f.type === 'video'"
                              title="Play video"
                            >
                              <b-icon pack="fas" icon="play" size="is-small"></b-icon>
                            </button>
                            <button
                              rounded
                              class="button is-info is-small is-outlined"
                              disabled
                              v-show="f.type === 'script'"
                            >
                              <b-icon pack="mdi" icon="pulse"></b-icon>
                            </button>
                            <button
                              rounded
                              class="button is-info is-small is-outlined"
                              disabled
                              v-show="f.type === 'hsp'"
                            >
                              <b-icon pack="mdi" icon="safety-goggles"></b-icon>
                            </button>
                            <button
                              rounded
                              class="button is-info is-small is-outlined"
                              disabled
                              v-show="f.type === 'subtitles'"
                            >
                              <b-icon pack="mdi" icon="subtitles"></b-icon>
                            </button>
                          </div>

                          <div class="col-name">
                            <div class="file-name-text" :title="f.filename">{{ f.filename }}</div>
                          </div>

                          <div class="col-duration">
                            <span v-if="f.duration > 1">{{ humanizeSeconds(f.duration) }}</span>
                            <span v-else>-</span>
                          </div>

                          <div class="col-size">
                            {{ prettyBytes(f.size) }}
                          </div>

                          <div class="col-actions">
                            <div class="file-actions-group">
                              <button class="button is-danger is-small is-outlined" title="Rename file" @click="renameFile(f)">
                                <b-icon pack="fas" icon="pen" size="is-small"></b-icon>
                              </button>
                              <button class="button is-danger is-small is-outlined" title="Delete file from disk" @click="removeFile(f)">
                                <b-icon pack="fas" icon="trash" size="is-small"></b-icon>
                              </button>
                              <button class="button is-dark is-small is-outlined" title="Unmatch file from scene" @click="unmatchFile(f)">
                                <b-icon pack="fas" icon="unlink" size="is-small"></b-icon>
                              </button>
                              <b-dropdown aria-role="list" position="is-bottom-left" append-to-body>
                                <template #trigger>
                                  <button class="button is-dark is-small is-outlined" title="More actions">
                                    <b-icon pack="mdi" icon="dots-horizontal" size="is-small"></b-icon>
                                  </button>
                                </template>
                                <b-dropdown-item v-if="f.type === 'video'" aria-role="listitem" @click="createThumbnail(f)">
                                  Create Thumbnail
                                </b-dropdown-item>
                                <b-dropdown-item aria-role="listitem" @click="deleteThumbnail(f)">
                                  Delete thumbnail
                                </b-dropdown-item>
                                <b-dropdown-item aria-role="listitem" @click="resetProjection(f)">
                                  Reset projection
                                </b-dropdown-item>
                                <b-dropdown-item aria-role="listitem" @click="resetFileName(scene, f)">
                                  Reset filename
                                </b-dropdown-item>
                              </b-dropdown>
                            </div>
                          </div>
                        </div>

                        <div v-if="f.type === 'script' && f.has_heatmap" class="file-row-previews heatmapFunscript">
                          <img :src="getHeatmapURL(f.id)" />
                        </div>

                        <!-- サムネイル抜粋表示 (12個・100x100) -->
                        <div v-if="f.type === 'video' && f.has_thumbnail" class="file-row-previews">
                          <FileThumbnailStrip
                            :file="f"
                            :max-count="12"
                            :current-time="currentPlayingFile && currentPlayingFile.id === f.id ? currentPlaybackTime : -1"
                            @thumbnail-clicked="sec => playFileAt(scene, f, sec)"
                          />
                        </div>
                      </div>
                    </template>
                  </div>
                </div>

                <div v-if="sceneTotalPages > 1 && !loadingScenes" class="scene-pagination-bar is-bottom">
                  <button
                    type="button"
                    class="scene-page-btn"
                    :disabled="sceneCurrentPage <= 1"
                    @click="goToScenePage(sceneCurrentPage - 1)"
                  >
                    前へ
                  </button>
                  <button
                    v-for="p in scenePageButtons"
                    :key="`bot-p-${p}`"
                    type="button"
                    class="scene-page-btn"
                    :class="{ 'is-active': p === sceneCurrentPage }"
                    @click="goToScenePage(p)"
                  >
                    {{ p }}
                  </button>
                  <button
                    type="button"
                    class="scene-page-btn"
                    :disabled="sceneCurrentPage >= sceneTotalPages"
                    @click="goToScenePage(sceneCurrentPage + 1)"
                  >
                    次へ
                  </button>
                  <span class="scene-page-info">{{ scenePageRangeLabel }}</span>
                </div>
                </template>
              </div>
            </div>
          </pane>
        </splitpanes>
      </section>

      <!-- 右側 Actor 一覧サイドレール -->
      <aside class="actor-rail" @wheel.prevent="onActorRailWheel">
        <button
          type="button"
          class="actor-rail-scroll-btn"
          @click="scrollActorRail(-220)"
          title="Scroll up"
        >
          &#9650;
        </button>

        <div class="actor-rail-list" ref="actorRailListRef">
          <div
            v-for="a in pageActors"
            :key="a.id"
            class="actor-rail-item"
            :class="{ 'is-active': actor && a.id === actor.id }"
            :title="a.name"
            @click="selectActorFromRail(a)"
          >
            <img
              :src="getImageURL(a.face_image_url || a.image_url, '200,fit')"
              class="actor-rail-face"
              :alt="a.name"
            />
            <span class="actor-rail-name">{{ a.name }}</span>
          </div>
        </div>

        <button
          type="button"
          class="actor-rail-scroll-btn"
          @click="scrollActorRail(220)"
          title="Scroll down"
        >
          &#9660;
        </button>
      </aside>
    </div>

    <div
      v-if="castHoverPreview && castHoverPreview.actor"
      class="scene-cast-hover-preview"
      :style="{ left: `${castHoverPreview.left}px`, top: `${castHoverPreview.top}px` }"
    >
      <img
        :src="getImageURL(castHoverPreview.actor.face_image_url || castHoverPreview.actor.image_url, '320,fit')"
        :alt="castHoverPreview.actor.name"
      />
      <div class="scene-cast-hover-name">{{ castHoverPreview.actor.name }}</div>
    </div>

    <div v-if="showDeleteActorModal" class="modal is-active delete-actor-modal">
      <div class="modal-background" @click="closeDeleteActorModal"></div>
      <div class="modal-card delete-actor-card">
        <header class="modal-card-head delete-actor-head">
          <p class="modal-card-title has-text-white is-size-6 has-text-weight-bold">
            <b-icon pack="mdi" icon="alert-circle-outline" size="is-small" type="is-danger" class="mr-2" />
            Actorの削除
          </p>
          <button type="button" class="delete" aria-label="close" :disabled="deletingActor" @click="closeDeleteActorModal"></button>
        </header>
        <section class="modal-card-body delete-actor-body">
          <p class="mb-3 has-text-light is-size-6">
            <strong>{{ actor && actor.name }}</strong> を削除します。削除方法を選択してください。
          </p>

          <div
            class="delete-mode-option"
            :class="{ 'is-selected': deleteActorMode === 'actor_only' }"
            @click="!deletingActor && (deleteActorMode = 'actor_only')"
          >
            <b-radio v-model="deleteActorMode" native-value="actor_only" :disabled="deletingActor" type="is-danger">
              <span class="has-text-weight-semibold has-text-white">女優データのみ削除</span>
            </b-radio>
            <p class="delete-mode-desc">
              女優データのみを削除します。紐づいているシーンや動画ファイルは残ります。
            </p>
          </div>

          <div
            class="delete-mode-option"
            :class="{ 'is-selected': deleteActorMode === 'files_only' }"
            @click="!deletingActor && (deleteActorMode = 'files_only')"
          >
            <b-radio v-model="deleteActorMode" native-value="files_only" :disabled="deletingActor" type="is-danger">
              <span class="has-text-weight-semibold has-text-white">女優に紐づいた動画ファイルのみ削除</span>
            </b-radio>
            <p class="delete-mode-desc">
              女優データとシーン情報は残し、この女優のみに紐づく動画ファイルのみを削除します。他の女優も紐づいているシーンの動画ファイルは削除されません。
            </p>
            <p v-if="deleteActorSceneSummary.total > 0" class="delete-mode-summary">
              対象シーン: {{ deleteActorSceneSummary.total }}件（削除対象: {{ deleteActorSceneSummary.deletable }}件 / 他女優ありのため除外: {{ deleteActorSceneSummary.skipped }}件）
            </p>
          </div>

          <div
            class="delete-mode-option"
            :class="{ 'is-selected': deleteActorMode === 'with_scenes' }"
            @click="!deletingActor && (deleteActorMode = 'with_scenes')"
          >
            <b-radio v-model="deleteActorMode" native-value="with_scenes" :disabled="deletingActor" type="is-danger">
              <span class="has-text-weight-semibold has-text-white">女優データと紐づくシーン（動画含む）もすべて削除</span>
            </b-radio>
            <p class="delete-mode-desc">
              この女優のみに紐づくシーンと動画ファイルをすべて削除します。他の女優も紐づいているシーンは削除されません。
            </p>
            <p v-if="deleteActorSceneSummary.total > 0" class="delete-mode-summary">
              対象シーン: {{ deleteActorSceneSummary.total }}件（削除対象: {{ deleteActorSceneSummary.deletable }}件 / 他女優ありのため除外: {{ deleteActorSceneSummary.skipped }}件）
            </p>
          </div>

          <p class="is-size-7 has-text-danger-light mt-3">
            ※ この操作は元に戻せません。
          </p>
        </section>
        <footer class="modal-card-foot delete-actor-foot">
          <button type="button" class="button is-dark" :disabled="deletingActor" @click="closeDeleteActorModal">
            キャンセル
          </button>
          <button
            type="button"
            class="button is-danger"
            :class="{ 'is-loading': deletingActor }"
            :disabled="deletingActor"
            @click="confirmDeleteActor"
          >
            削除する
          </button>
        </footer>
      </div>
    </div>

    <MergeActorsModal
      :active="showMergeModal"
      :initialTarget="actor"
      @close="showMergeModal = false"
      @merged="onActorMerged"
    />

    <button class="modal-close is-large" aria-label="close" @click="close"></button>
  </div>
</template>

<script>
import ky from 'ky'
import prettyBytes from 'pretty-bytes'
import { format, parseISO } from 'date-fns'
import VueLoadImage from 'vue-load-image'
import GlobalEvents from 'vue-global-events'
import StarRating from 'vue-star-rating'
import { Splitpanes, Pane } from 'splitpanes'
import 'splitpanes/dist/splitpanes.css'

import ActorFavouriteButton from '../../components/ActorFavouriteButton'
import ActorWatchlistButton from '../../components/ActorWatchlistButton'
import ActorEditButton from '../../components/ActorEditButton'
import ActorEditImageButton from '../../components/ActorEditImageButton'
import ActorRatingAndGenres from '../../components/ActorRatingAndGenres'
import FavouriteButton from '../../components/FavouriteButton'
import EditButton from '../../components/EditButton'
import DeleteButton from '../../components/DeleteButton'
import SceneRatings from '../../components/SceneRatings'
import FileThumbnailStrip from '../../components/FileThumbnailStrip'
import Vr180Player from '../../components/Vr180Player'
import NewVr180Player from '../../components/NewVr180Player'
import FunVr180Player from '../../components/FunVr180Player'
import MergeActorsModal from './MergeActorsModal.vue'

export default {
  name: 'ActorCollectionDetails',
  components: {
    VueLoadImage,
    GlobalEvents,
    StarRating,
    Splitpanes,
    Pane,
    ActorFavouriteButton,
    ActorWatchlistButton,
    ActorEditButton,
    ActorEditImageButton,
    ActorRatingAndGenres,
    FavouriteButton,
    EditButton,
    DeleteButton,
    SceneRatings,
    FileThumbnailStrip,
    Vr180Player,
    NewVr180Player,
    FunVr180Player,
    MergeActorsModal
  },
  data () {
    return {
      activeMedia: 0,
      galleryMode: 'all',
      carouselSlide: 0,
      galleryThumbsReady: true,
      thumbStripTimer: null,
      prefetchTimer: null,
      sceneLoadRunId: 0,
      hideRightPane: false,
      isDoubleAngle: false,
      doubleAngleLeftRatio: 30,
      prevHideRightPaneBeforeDouble: null,
      onlyWithVideos: false,
      loadingScenes: false,
      scenePageSize: 20,
      sceneCurrentPage: 1,
      detailedScenes: [],
      expandedSceneIds: {},
      selectedScene: null,
      currentPlayingScene: null,
      currentPlayingFile: null,
      currentPlaybackTime: -1,
      playQueue: [],
      isPlayAllActive: false,
      showActorImageTooltip: false,
      isActorHeaderCollapsed: false,
      isActorHeaderHovered: false,
      isHeaderTransitioningOut: false,
      headerTransitionTimer: null,
      compactHeaderHeight: 84,
      lastCollapseTimestamp: 0,
      actorHeaderObserver: null,
      enrichingActor: false,
      creatingThumbnailFileIds: {},
      thumbnailRequestChain: Promise.resolve(),
      editingBodySizes: false,
      savingBodySizes: false,
      bodyForm: {
        cup_size: '',
        band_size: 0,
        waist_size: 0,
        hip_size: 0,
        height: 0
      },
      showDeleteActorModal: false,
      deleteActorMode: 'actor_only',
      deletingActor: false,
      showMergeModal: false,
      galleryActionBusy: false,
      castHoverPreview: null
    }
  },
  computed: {
    actor () {
      return this.$store.state.overlay.actorcollection.actor
    },
    currentActorCupSize () {
      if (this.actor && this.actor.cup_size) {
        return String(this.actor.cup_size)
      }
      if (this.currentPlayingScene && Array.isArray(this.currentPlayingScene.cast)) {
        const match = this.currentPlayingScene.cast.find(c => c && c.cup_size)
        if (match) return String(match.cup_size)
      }
      return ''
    },
    currentPlayingSceneCast () {
      if (!this.currentPlayingScene || !Array.isArray(this.currentPlayingScene.cast)) return []
      return this.currentPlayingScene.cast.filter(c => c && !(c.name || '').startsWith('aka:'))
    },
    pageActors () {
      const customActors = this.$store.state.overlay.actorcollection.actors
      if (Array.isArray(customActors)) {
        return customActors
      }
      return this.$store.state.actorList.actors || []
    },
    prevActorObj () {
      if (!this.actor || !this.pageActors.length) return null
      const i = this.pageActors.findIndex(a => a.id === this.actor.id)
      if (i <= 0) return null
      return this.pageActors[i - 1]
    },
    nextActorObj () {
      if (!this.actor || !this.pageActors.length) return null
      const i = this.pageActors.findIndex(a => a.id === this.actor.id)
      if (i === -1 || i >= this.pageActors.length - 1) return null
      return this.pageActors[i + 1]
    },
    actorImages () {
      if (!this.actor) return []
      let arr = []
      if (this.actor.image_arr) {
        try {
          arr = JSON.parse(this.actor.image_arr).filter(im => im && im !== '')
        } catch (e) {
          arr = []
        }
      }
      if (arr.length === 0 && this.actor.image_url) {
        return [this.actor.image_url]
      }
      return arr
    },
    selectedSceneImages () {
      if (!this.selectedScene) return []
      return this.extractSceneImages(this.selectedScene)
    },
    allGalleryImages () {
      const seen = new Set()
      const list = []
      const pushUnique = (u) => {
        if (u && !seen.has(u)) {
          seen.add(u)
          list.push(u)
        }
      }
      if (this.selectedScene) {
        this.extractSceneImages(this.selectedScene).forEach(pushUnique)
      }
      this.actorImages.forEach(pushUnique)
      this.detailedScenes.forEach(sc => {
        if (sc.cover_url) pushUnique(sc.cover_url)
      })
      return list
    },
    galleryImages () {
      if (this.galleryMode === 'scene' && this.selectedScene) {
        return this.selectedSceneImages
      }
      if (this.galleryMode === 'actor') {
        return this.actorImages
      }
      return this.allGalleryImages
    },
    currentGalleryImageUrl () {
      return this.galleryImages[this.carouselSlide] || ''
    },
    canDeleteCurrentGalleryImage () {
      if (!this.currentGalleryImageUrl || !this.actor) return false
      return this.actorImages.includes(this.currentGalleryImageUrl)
    },
    filteredScenes () {
      if (!this.onlyWithVideos) return this.detailedScenes
      return this.detailedScenes.filter(sc => this.getVideoFiles(sc).length > 0)
    },
    totalActorSceneCount () {
      if (this.isUnassignedActor && typeof this.actor.unassigned_total === 'number') {
        return this.actor.unassigned_total
      }
      if (this.actor && Array.isArray(this.actor.scenes)) {
        return this.actor.scenes.length
      }
      return this.detailedScenes.length
    },
    sceneTotalPages () {
      return Math.max(1, Math.ceil(this.totalActorSceneCount / this.scenePageSize))
    },
    scenePageRangeLabel () {
      if (this.totalActorSceneCount === 0) return '0件'
      const start = (this.sceneCurrentPage - 1) * this.scenePageSize + 1
      const end = Math.min(this.totalActorSceneCount, this.sceneCurrentPage * this.scenePageSize)
      return `${start}〜${end} / ${this.totalActorSceneCount}件`
    },
    scenePageButtons () {
      const total = this.sceneTotalPages
      const pages = []
      for (let i = 1; i <= total; i++) {
        pages.push(i)
      }
      return pages
    },
    totalVideoCount () {
      return this.detailedScenes.reduce((sum, sc) => sum + this.getVideoFiles(sc).length, 0)
    },
    favouriteSceneCount () {
      return this.detailedScenes.filter(sc => sc.favourite).length
    },
    deleteActorSceneSummary () {
      const total = this.detailedScenes.length
      if (!this.actor || total === 0) {
        return { total: 0, deletable: 0, skipped: 0 }
      }
      let deletable = 0
      let skipped = 0
      this.detailedScenes.forEach(sc => {
        const otherActors = Array.isArray(sc.cast)
          ? sc.cast.filter(c => c.id !== this.actor.id && !(c.name || '').startsWith('aka:'))
          : []
        if (otherActors.length > 0) {
          skipped += 1
        } else {
          deletable += 1
        }
      })
      return { total, deletable, skipped }
    },
    isActorHeaderOverlay () {
      return this.isActorHeaderCollapsed && (this.isActorHeaderHovered || this.isHeaderTransitioningOut)
    },
    isActorHeaderCompact () {
      return this.isActorHeaderCollapsed && !this.isActorHeaderHovered
    },
    isUnassignedActor () {
      return !!(this.actor && (this.actor.id === '__UNASSIGNED__' || this.actor.is_unassigned))
    },
    actorHeaderSlotStyle () {
      if (this.isActorHeaderOverlay) {
        return { height: `${this.compactHeaderHeight}px` }
      }
      return {}
    }
  },
  watch: {
    'actor.id': {
      immediate: true,
      handler () {
        this.stopAndResetPlayer()
        this.activeMedia = 0
        this.isDoubleAngle = false
        this.prevHideRightPaneBeforeDouble = null
        this.galleryMode = this.isUnassignedActor ? 'scene' : 'actor'
        this.sceneCurrentPage = 1
        this.carouselSlide = 0
        this.editingBodySizes = false
        this.scheduleThumbStripAndPrefetch()
        if (this.headerTransitionTimer) {
          clearTimeout(this.headerTransitionTimer)
          this.headerTransitionTimer = null
        }
        this.isActorHeaderCollapsed = false
        this.isActorHeaderHovered = false
        this.isHeaderTransitioningOut = false
        this.$nextTick(() => {
          if (this.$refs.scenesScrollRef) {
            this.$refs.scenesScrollRef.scrollTop = 0
          }
        })
        this.loadActorScenes()
        this.scrollActiveActorIntoView()
        this.updateActorHeaderHeight()
        this.recordRecentCollectionActor(this.actor)
        this.refreshCurrentActorFromServer()
      }
    }
  },
  mounted () {
    this.updateActorHeaderHeight()
    if (typeof ResizeObserver !== 'undefined' && this.$refs.actorHeader) {
      this.actorHeaderObserver = new ResizeObserver(() => {
        this.updateActorHeaderHeight()
      })
      this.actorHeaderObserver.observe(this.$refs.actorHeader)
    }
  },
  beforeDestroy () {
    if (this.headerTransitionTimer) {
      clearTimeout(this.headerTransitionTimer)
      this.headerTransitionTimer = null
    }
    if (this.actorHeaderObserver) {
      this.actorHeaderObserver.disconnect()
      this.actorHeaderObserver = null
    }
    if (this.thumbStripTimer) {
      clearTimeout(this.thumbStripTimer)
      this.thumbStripTimer = null
    }
    if (this.prefetchTimer) {
      clearTimeout(this.prefetchTimer)
      this.prefetchTimer = null
    }
  },
  methods: {
    getActorPrimaryGalleryUrl (targetActor) {
      if (!targetActor) return ''
      if (targetActor.image_arr) {
        try {
          const arr = JSON.parse(targetActor.image_arr).filter(im => im && im !== '')
          if (arr.length > 0) return arr[0]
        } catch (e) {
          // ignore parse error
        }
      }
      return targetActor.image_url || ''
    },
    scheduleThumbStripAndPrefetch () {
      this.galleryThumbsReady = false
      if (this.thumbStripTimer) {
        clearTimeout(this.thumbStripTimer)
        this.thumbStripTimer = null
      }
      if (this.prefetchTimer) {
        clearTimeout(this.prefetchTimer)
        this.prefetchTimer = null
      }
      // 1枚目のメイン画像とActorタブの通信を優先した直後にサムネイルストリップを描画する
      this.thumbStripTimer = setTimeout(() => {
        this.thumbStripTimer = null
        this.galleryThumbsReady = true
      }, 60)
      // 切り替え落ち着いた後に前後のActorの1枚目画像を先読みする
      this.prefetchTimer = setTimeout(() => {
        this.prefetchTimer = null
        ;[this.nextActorObj, this.prevActorObj].forEach(adj => {
          const rawUrl = this.getActorPrimaryGalleryUrl(adj)
          if (!rawUrl) return
          const img = new Image()
          img.src = this.getImageURL(rawUrl, '700x')
        })
      }, 280)
    },
    async refreshCurrentActorFromServer () {
      if (this.isUnassignedActor) return
      const targetId = this.actor && this.actor.id
      if (!targetId) return
      try {
        const fresh = await ky.get(`/api/actor/${targetId}`).json()
        if (!fresh || !fresh.id || !this.actor || this.actor.id !== fresh.id) return
        this.$store.commit('overlay/updateActorCollectionActor', fresh)
        this.$store.commit('actorList/updateActor', fresh)
        this.recordRecentCollectionActor(fresh)
        window.dispatchEvent(new CustomEvent('xbvr-actor-updated', { detail: fresh }))
      } catch (e) {
        // ignore network errors
      }
    },
    recordRecentCollectionActor (actor) {
      if (!actor || !actor.id || actor.id === '__UNASSIGNED__' || actor.is_unassigned) return
      const key = 'xbvr_recent_collection_actors'
      try {
        const raw = localStorage.getItem(key)
        const list = raw ? JSON.parse(raw) : []
        const filtered = Array.isArray(list) ? list.filter(a => a && a.id !== actor.id) : []
        const snapshot = {
          id: actor.id,
          actor_id: actor.actor_id,
          name: actor.name,
          furigana: actor.furigana,
          image_url: actor.image_url,
          face_image_url: actor.face_image_url,
          image_arr: actor.image_arr || '',
          star_rating: actor.star_rating,
          rating_face: actor.rating_face || 0,
          rating_style: actor.rating_style || 0,
          rating_bust: actor.rating_bust || 0,
          rating_vibe: actor.rating_vibe || 0,
          rating_preference: actor.rating_preference || 0,
          rating_erotic: actor.rating_erotic || 0,
          cup_size: actor.cup_size || '',
          band_size: actor.band_size || 0,
          waist_size: actor.waist_size || 0,
          hip_size: actor.hip_size || 0,
          height: actor.height || 0,
          scene_rating_average: actor.scene_rating_average,
          avail_count: actor.avail_count,
          nationality: actor.nationality,
          birth_date: actor.birth_date,
          watchlist: actor.watchlist,
          favourite: actor.favourite,
          genre_tags: actor.genre_tags || '',
          scenes: Array.isArray(actor.scenes)
            ? actor.scenes.map(s => ({ id: s.id, is_available: s.is_available }))
            : []
        }
        filtered.unshift(snapshot)
        localStorage.setItem(key, JSON.stringify(filtered.slice(0, 50)))
        window.dispatchEvent(new CustomEvent('xbvr-recent-actors-updated'))
        ky.post(`/api_custom/actor/recent/${actor.id}`, { json: {} }).catch(() => {})
      } catch (e) {
        // ignore storage quota errors
      }
    },
    async enrichCurrentActor () {
      if (!this.actor || !this.actor.id || this.isUnassignedActor || this.enrichingActor) return
      this.enrichingActor = true
      try {
        const res = await ky.post(`/api_custom/actor/enrich/${this.actor.id}`, {
          json: {},
          timeout: 30000
        }).json()
        if (res && res.actor) {
          this.$store.commit('overlay/updateActorCollectionActor', res.actor)
          this.$store.commit('actorList/updateActor', res.actor)
          window.dispatchEvent(new CustomEvent('xbvr-actor-updated', { detail: res.actor }))
          this.updateActorHeaderHeight()
        }
        this.$buefy.toast.open({
          message: res && res.changed ? 'プロフィール情報を補完しました' : '補完できる新しい情報はありませんでした',
          type: res && res.changed ? 'is-success' : 'is-info'
        })
      } catch (e) {
        this.$buefy.toast.open({ message: 'プロフィール補完に失敗しました', type: 'is-danger' })
      } finally {
        this.enrichingActor = false
      }
    },
    toggleBodySizeEditor () {
      if (this.editingBodySizes) {
        this.editingBodySizes = false
        this.$nextTick(() => this.updateActorHeaderHeight())
        return
      }
      const a = this.actor || {}
      this.bodyForm = {
        cup_size: a.cup_size || '',
        band_size: a.band_size || 0,
        waist_size: a.waist_size || 0,
        hip_size: a.hip_size || 0,
        height: a.height || 0
      }
      this.editingBodySizes = true
      this.$nextTick(() => this.updateActorHeaderHeight())
    },
    async saveBodySizes () {
      if (!this.actor || !this.actor.id || this.savingBodySizes) return
      this.savingBodySizes = true
      try {
        const toInt = (v) => {
          const n = parseInt(v, 10)
          return Number.isFinite(n) && n > 0 ? n : 0
        }
        const res = await ky.post(`/api_custom/actor/body/${this.actor.id}`, {
          json: {
            cup_size: (this.bodyForm.cup_size || '').trim(),
            band_size: toInt(this.bodyForm.band_size),
            waist_size: toInt(this.bodyForm.waist_size),
            hip_size: toInt(this.bodyForm.hip_size),
            height: toInt(this.bodyForm.height)
          }
        }).json()
        if (res && res.actor) {
          this.$store.commit('overlay/updateActorCollectionActor', res.actor)
          this.$store.commit('actorList/updateActor', res.actor)
          window.dispatchEvent(new CustomEvent('xbvr-actor-updated', { detail: res.actor }))
        }
        this.editingBodySizes = false
        this.$nextTick(() => this.updateActorHeaderHeight())
        this.$buefy.toast.open({
          message: 'サイズ情報を保存しました',
          type: 'is-success'
        })
      } catch (e) {
        this.$buefy.toast.open({
          message: 'サイズ情報の保存に失敗しました（カップ表記などをご確認ください）',
          type: 'is-danger'
        })
      } finally {
        this.savingBodySizes = false
      }
    },
    deleteCurrentActor () {
      if (!this.actor || !this.actor.id) return
      this.deleteActorMode = 'actor_only'
      this.showDeleteActorModal = true
    },
    closeDeleteActorModal () {
      if (this.deletingActor) return
      this.showDeleteActorModal = false
    },
    onPlayerTimeUpdate (sec) {
      const val = Number(sec)
      if (!Number.isFinite(val)) return
      // サムネイル区間の判定には秒単位で十分なため、不要な再描画を抑える
      const rounded = Math.floor(val)
      if (rounded !== this.currentPlaybackTime) {
        this.currentPlaybackTime = rounded
      }
    },
    onActorMerged (res) {
      if (res && res.actor && res.actor.id) {
        this.$store.commit('actorList/updateActor', res.actor)
        this.$store.commit('overlay/showActorCollectionDetails', {
          actor: res.actor,
          actorList: this.$store.state.overlay.actorcollection.actorList
        })
      }
      this.$store.dispatch('actorList/filters')
      this.$store.dispatch('actorList/load', { offset: 0 })
      if (typeof this.loadActorScenes === 'function') {
        this.loadActorScenes()
      }
    },
    async confirmDeleteActor () {
      if (!this.actor || !this.actor.id || this.deletingActor) return
      const mode = this.deleteActorMode
      const actorName = this.actor.name
      this.deletingActor = true
      if (mode === 'with_scenes' || mode === 'files_only') {
        const wasPlaying = Boolean(this.currentPlayingFile)
        this.stopAndResetPlayer()
        if (wasPlaying) {
          await this.$nextTick()
          await new Promise(resolve => setTimeout(resolve, 250))
        }
      }
      try {
        const res = await ky.delete(`/api/actor/delete/${this.actor.id}?mode=${mode}`, {
          timeout: 60000
        }).json()
        const ds = res && typeof res.deleted_scenes === 'number' ? res.deleted_scenes : 0
        const df = res && typeof res.deleted_files === 'number' ? res.deleted_files : 0
        const ss = res && typeof res.skipped_scenes === 'number' ? res.skipped_scenes : 0
        const ff = res && typeof res.failed_files === 'number' ? res.failed_files : 0

        if (mode === 'files_only') {
          let msg = `${actorName} に紐づく動画ファイル ${df}件を削除しました`
          if (ss > 0) msg += `（他女優あり ${ss}件を除外`
          if (ff > 0) msg += `${ss > 0 ? '、' : '（'}ファイル削除失敗 ${ff}件`
          if (ss > 0 || ff > 0) msg += '）'
          this.$buefy.toast.open({ message: msg, type: ff > 0 ? 'is-warning' : 'is-success', duration: 5000 })
          this.showDeleteActorModal = false
          if (res && res.actor && res.actor.id) {
            this.$store.commit('overlay/updateActorCollectionActor', res.actor)
            this.$store.commit('actorList/updateActor', res.actor)
          }
          await this.loadActorScenes()
          this.$store.dispatch('actorList/load', { offset: 0 })
        } else if (mode === 'with_scenes') {
          let msg = `${actorName} を削除しました（シーン ${ds}件・動画 ${df}件を削除`
          if (ss > 0) msg += `、他女優あり ${ss}件を除外`
          if (ff > 0) msg += `、ファイル削除失敗 ${ff}件`
          msg += '）'
          this.$buefy.toast.open({ message: msg, type: ff > 0 ? 'is-warning' : 'is-success', duration: 5000 })
          this.showDeleteActorModal = false
          this.$store.commit('overlay/hideActorCollection')
          this.$store.dispatch('actorList/load', { offset: 0 })
        } else {
          this.$buefy.toast.open({ message: `${actorName} を削除しました`, type: 'is-success' })
          this.showDeleteActorModal = false
          this.$store.commit('overlay/hideActorCollection')
          this.$store.dispatch('actorList/load', { offset: 0 })
        }
      } catch (e) {
        this.$buefy.toast.open({ message: 'Actorの削除に失敗しました', type: 'is-danger' })
      } finally {
        this.deletingActor = false
      }
    },
    stopAndResetPlayer () {
      const players = [this.$refs.vrPlayer, this.$refs.newVrPlayer, this.$refs.funVrPlayer]
      players.forEach(player => {
        if (player && player.$refs && player.$refs.vrVideo) {
          try {
            player.$refs.vrVideo.pause()
            player.$refs.vrVideo.removeAttribute('src')
            player.$refs.vrVideo.load()
          } catch (e) {
            // ignore
          }
        }
      })
      this.currentPlayingFile = null
      this.currentPlayingScene = null
      this.playQueue = []
      this.isPlayAllActive = false
    },
    toggleDoubleAngle () {
      if (!this.isDoubleAngle) {
        this.prevHideRightPaneBeforeDouble = this.hideRightPane
        this.hideRightPane = true
        this.doubleAngleLeftRatio = 30
        this.isDoubleAngle = true
        if (this.activeMedia === 0) {
          this.activeMedia = 1
        }
      } else {
        this.isDoubleAngle = false
        if (this.prevHideRightPaneBeforeDouble !== null) {
          this.hideRightPane = this.prevHideRightPaneBeforeDouble
          this.prevHideRightPaneBeforeDouble = null
        }
      }
    },
    updateActorHeaderHeight () {
      this.$nextTick(() => {
        const el = this.$refs.actorHeader
        if (el && el.offsetHeight && this.isActorHeaderCompact) {
          this.compactHeaderHeight = el.offsetHeight
        }
      })
    },
    onScenesScroll (e) {
      const scrollTop = e && e.target ? e.target.scrollTop : 0
      if (scrollTop > 0) {
        if (!this.isActorHeaderCollapsed) {
          this.isActorHeaderCollapsed = true
          this.lastCollapseTimestamp = Date.now()
          this.updateActorHeaderHeight()
        }
      } else {
        // 縮小直後の領域拡大によるブラウザの自動 scrollTop=0 クランプでの無限ループを防ぐ
        if (this.isActorHeaderCollapsed && Date.now() - this.lastCollapseTimestamp > 250) {
          if (this.headerTransitionTimer) {
            clearTimeout(this.headerTransitionTimer)
            this.headerTransitionTimer = null
          }
          this.isActorHeaderCollapsed = false
          this.isActorHeaderHovered = false
          this.isHeaderTransitioningOut = false
        }
      }
    },
    onActorHeaderMouseEnter () {
      if (this.headerTransitionTimer) {
        clearTimeout(this.headerTransitionTimer)
        this.headerTransitionTimer = null
      }
      if (this.isActorHeaderCollapsed) {
        if (!this.isHeaderTransitioningOut) {
          const el = this.$refs.actorHeader
          if (el && el.offsetHeight) {
            this.compactHeaderHeight = el.offsetHeight
          }
        }
        this.isHeaderTransitioningOut = false
        this.isActorHeaderHovered = true
      }
    },
    onActorHeaderMouseLeave () {
      if (!this.isActorHeaderHovered) return
      this.isActorHeaderHovered = false
      this.isHeaderTransitioningOut = true
      if (this.headerTransitionTimer) {
        clearTimeout(this.headerTransitionTimer)
      }
      this.headerTransitionTimer = setTimeout(() => {
        this.isHeaderTransitioningOut = false
        this.headerTransitionTimer = null
      }, 220)
    },
    format,
    parseISO,
    prettyBytes,
    humanizeSeconds (seconds) {
      return new Date(seconds * 1000).toISOString().substr(11, 8)
    },
    getImageURL (u, size) {
      if (!u) return '/ui/images/blank_female_profile.png'
      if (u.startsWith('http://') || u.startsWith('https://')) {
        return `/img/${size || '700,fit'}/${u.replace('://', ':/')}`
      }
      return u
    },
    getIndicatorURL (idx) {
      if (this.galleryImages[idx] !== undefined) {
        return this.getImageURL(this.galleryImages[idx], 'x85')
      }
      return '/ui/images/blank_female_profile.png'
    },
    getHeatmapURL (fileId) {
      return `/api/dms/heatmap/${fileId}`
    },
    extractSceneImages (scene) {
      const imgs = []
      if (scene.cover_url) imgs.push(scene.cover_url)
      if (scene.images) {
        try {
          const parsed = typeof scene.images === 'string' ? JSON.parse(scene.images) : scene.images
          if (Array.isArray(parsed)) {
            parsed.forEach(item => {
              if (item && item.url) imgs.push(item.url)
            })
          }
        } catch (e) {
          // ignore malformed JSON
        }
      }
      return imgs
    },
    goToScenePage (page) {
      const next = Math.min(Math.max(1, page), this.sceneTotalPages)
      if (next === this.sceneCurrentPage) return
      this.sceneCurrentPage = next
      this.$nextTick(() => {
        if (this.$refs.scenesScrollRef) {
          this.$refs.scenesScrollRef.scrollTop = 0
        }
      })
      this.loadActorScenes()
    },
    async loadActorScenes () {
      const runId = ++this.sceneLoadRunId
      const targetActorId = this.actor && this.actor.id
      if (!targetActorId) {
        this.detailedScenes = []
        return
      }
      this.loadingScenes = true
      this.selectedScene = null
      this.carouselSlide = 0
      this.expandedSceneIds = {}
      this.detailedScenes = []

      // 女優未設定リストは専用APIからPreload済みデータを1リクエストでページ取得する
      if (this.isUnassignedActor) {
        try {
          const res = await ky.get('/api_custom/actor/unassigned_scenes', {
            searchParams: {
              page: this.sceneCurrentPage,
              limit: this.scenePageSize
            },
            timeout: 30000
          }).json()
          if (runId !== this.sceneLoadRunId || !this.actor || this.actor.id !== targetActorId) {
            return
          }
          const scenes = res && Array.isArray(res.scenes) ? res.scenes : []
          if (res && typeof res.total === 'number') {
            this.$set(this.actor, 'unassigned_total', res.total)
          }
          this.detailedScenes = scenes
          const expanded = {}
          scenes.forEach(sc => {
            expanded[sc.id] = true
          })
          this.expandedSceneIds = expanded
          if (scenes.length > 0) {
            this.selectedScene = scenes[0]
          }
        } catch (e) {
          this.detailedScenes = []
        } finally {
          if (runId === this.sceneLoadRunId) {
            this.loadingScenes = false
          }
        }
        return
      }

      if (!this.actor.scenes) {
        this.loadingScenes = false
        this.detailedScenes = []
        return
      }

      const total = this.actor.scenes.length
      const maxPage = Math.max(1, Math.ceil(total / this.scenePageSize))
      if (this.sceneCurrentPage > maxPage) {
        this.sceneCurrentPage = 1
      }
      const start = (this.sceneCurrentPage - 1) * this.scenePageSize
      const rawScenes = this.actor.scenes.slice(start, start + this.scenePageSize)
      const results = new Array(rawScenes.length)
      const concurrency = 4
      let cursor = 0

      const worker = async () => {
        while (cursor < rawScenes.length) {
          if (runId !== this.sceneLoadRunId || !this.actor || this.actor.id !== targetActorId) {
            return
          }
          const idx = cursor++
          const s = rawScenes[idx]
          results[idx] = await ky.get(`/api/scene/${s.id}`).json().catch(() => s)
        }
      }

      try {
        // メイン画像とActor情報のリクエストが先に発火できるよう1フレーム待機
        await new Promise(resolve => setTimeout(resolve, 40))
        if (runId !== this.sceneLoadRunId || !this.actor || this.actor.id !== targetActorId) {
          return
        }
        const workers = Array.from({ length: Math.min(concurrency, rawScenes.length) }, () => worker())
        await Promise.all(workers)
        if (runId !== this.sceneLoadRunId || !this.actor || this.actor.id !== targetActorId) {
          return
        }
        const scenes = results.filter(Boolean)
        this.detailedScenes = scenes
        const expanded = {}
        scenes.forEach(sc => {
          expanded[sc.id] = true
        })
        this.expandedSceneIds = expanded
        if (scenes.length > 0) {
          this.selectedScene = scenes[0]
        }
      } finally {
        if (runId === this.sceneLoadRunId) {
          this.loadingScenes = false
        }
      }
    },
    getVideoFiles (scene) {
      if (!scene || !scene.file) return []
      return scene.file.filter(f => f.type === 'video')
    },
    getPrimaryVideo (scene) {
      const videos = this.getVideoFiles(scene)
      return videos.length > 0 ? videos[0] : null
    },
    calcSceneOverall (scene) {
      if (!scene) return 0
      const cast = Array.isArray(scene.cast) ? scene.cast : []
      const storeActors = this.$store.state.actorList.actors || []
      const castVals = cast.map(a => {
        if (this.actor && a.id === this.actor.id) {
          return Number(this.actor.star_rating) || 0
        }
        const found = storeActors.find(sa => sa.id === a.id)
        return Number(found ? found.star_rating : a.star_rating) || 0
      }).filter(v => v > 0)
      const actorAvg = castVals.length > 0
        ? Math.round((castVals.reduce((a, b) => a + b, 0) / castVals.length) * 10) / 10
        : 0
      const vals = [
        actorAvg,
        Number(scene.rating_video_quality) || 0,
        Number(scene.rating_play) || 0,
        Number(scene.rating_appeal) || 0
      ].filter(v => v > 0)
      if (vals.length === 0) return 0
      return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10
    },
    formatResolutionBadge (file) {
      if (!file) return ''
      const w = file.video_width || 0
      const h = file.video_height || 0
      if (w >= 7000 || h >= 3800) return '8K'
      if (w >= 3800 || h >= 2000) return '4K'
      if (w >= 1900 || h >= 1000) return '1080p'
      if (h > 0) return `${h}p`
      return ''
    },
    formatCodecBadge (codec) {
      if (!codec) return ''
      const c = codec.toLowerCase()
      if (c === 'h264') return 'H.264'
      if (c === 'hevc' || c === 'h265') return 'H.265'
      return codec.toUpperCase()
    },
    formatProjectionBadge (proj) {
      if (!proj) return ''
      const map = {
        '180_sbs': '180° SBS',
        '180_tb': '180° TB',
        '180_mono': '180° MONO',
        '360_sbs': '360° SBS',
        '360_tb': '360° TB',
        '360_mono': '360° MONO',
        'flat': 'Flat'
      }
      return map[proj] || proj
    },
    sortedFiles (scene) {
      if (!scene || !scene.file) return []
      const order = { video: 0, script: 1, hsp: 2, subtitles: 3 }
      return [...scene.file].sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9))
    },
    isSceneExpanded (sceneId) {
      return !!this.expandedSceneIds[sceneId]
    },
    toggleSceneExpand (scene) {
      this.$set(this.expandedSceneIds, scene.id, !this.expandedSceneIds[scene.id])
      this.selectedScene = scene
    },
    setAllExpanded (expanded) {
      const next = {}
      this.detailedScenes.forEach(sc => {
        next[sc.id] = expanded
      })
      this.expandedSceneIds = next
    },
    selectSceneGallery (scene) {
      this.selectedScene = scene
      this.galleryMode = 'scene'
      this.carouselSlide = 0
      this.activeMedia = 0
    },
    openSceneDetails (scene) {
      this.close()
      this.$store.commit('overlay/showDetails', { scene })
    },
    onSceneDeleted (scene) {
      this.detailedScenes = this.detailedScenes.filter(sc => sc.id !== scene.id)
      if (this.selectedScene && this.selectedScene.id === scene.id) {
        this.selectedScene = this.detailedScenes.length > 0 ? this.detailedScenes[0] : null
      }
      if (this.currentPlayingScene && this.currentPlayingScene.id === scene.id) {
        this.currentPlayingScene = null
        this.currentPlayingFile = null
      }
    },
    playAllScene (scene) {
      const videos = this.getVideoFiles(scene)
      if (videos.length === 0) return
      this.playQueue = videos
      this.isPlayAllActive = true
      this.playFileAt(scene, videos[0], null, true)
    },
    onPlayerEnded () {
      if (!this.isPlayAllActive || !this.currentPlayingFile || this.playQueue.length === 0) {
        return
      }
      const currentIdx = this.playQueue.findIndex(f => f.id === this.currentPlayingFile.id)
      if (currentIdx >= 0 && currentIdx + 1 < this.playQueue.length) {
        const nextFile = this.playQueue[currentIdx + 1]
        this.playFileAt(this.currentPlayingScene, nextFile, null, true)
      } else {
        this.isPlayAllActive = false
      }
    },
    playFile (scene, file) {
      this.playQueue = []
      this.isPlayAllActive = false
      this.playFileAt(scene, file, null, false)
    },
    playFileAt (scene, file, startSeconds, keepQueue = false) {
      if (!keepQueue) {
        this.playQueue = []
        this.isPlayAllActive = false
      }
      const isSameFile = this.currentPlayingFile && this.currentPlayingFile.id === file.id
      const wasPlayerActive = this.activeMedia === 1 || this.activeMedia === 2 || this.activeMedia === 3
      const targetMedia = (this.activeMedia === 2 || this.activeMedia === 3) ? this.activeMedia : 1

      this.selectedScene = scene
      this.currentPlayingScene = scene
      this.currentPlayingFile = file
      this.activeMedia = targetMedia

      if (startSeconds !== null && startSeconds !== undefined) {
        this.$nextTick(() => {
          const player = targetMedia === 3
            ? this.$refs.funVrPlayer
            : (targetMedia === 2 ? this.$refs.newVrPlayer : this.$refs.vrPlayer)
          if (!player) return
          if (isSameFile && wasPlayerActive) {
            player.seekTo(startSeconds)
          } else {
            const videoEl = player.$refs && player.$refs.vrVideo
            if (videoEl) {
              const onLoaded = () => {
                player.seekTo(startSeconds)
              }
              videoEl.addEventListener('loadedmetadata', onLoaded, { once: true })
            }
          }
        })
      }
    },
    replaceSceneInList (updatedScene) {
      if (!updatedScene || !updatedScene.id) return
      const idx = this.detailedScenes.findIndex(sc => sc.id === updatedScene.id)
      if (idx >= 0) {
        this.$set(this.detailedScenes, idx, updatedScene)
      }
      if (this.actor && Array.isArray(this.actor.scenes)) {
        const aIdx = this.actor.scenes.findIndex(sc => sc.id === updatedScene.id)
        if (aIdx >= 0) {
          this.$set(this.actor.scenes, aIdx, Object.assign({}, this.actor.scenes[aIdx], updatedScene))
        }
      }
      if (this.selectedScene && this.selectedScene.id === updatedScene.id) {
        this.selectedScene = updatedScene
      }
      if (this.currentPlayingScene && this.currentPlayingScene.id === updatedScene.id) {
        this.currentPlayingScene = updatedScene
      }
      this.$store.commit('sceneList/updateScene', updatedScene)
    },
    removeFileFromSceneList (sceneId, fileId) {
      const stripFile = (sc) => {
        if (!sc || !Array.isArray(sc.file)) return sc
        return Object.assign({}, sc, {
          file: sc.file.filter(f => f && f.id !== fileId)
        })
      }
      const idx = this.detailedScenes.findIndex(sc => sc.id === sceneId)
      if (idx >= 0) {
        this.$set(this.detailedScenes, idx, stripFile(this.detailedScenes[idx]))
      }
      if (this.selectedScene && this.selectedScene.id === sceneId) {
        this.selectedScene = stripFile(this.selectedScene)
      }
    },
    unmatchFile (file) {
      this.$buefy.dialog.confirm({
        title: 'Unmatch file',
        message: `You're about to unmatch the file <strong>${file.filename}</strong> from this scene. Afterwards, it can be matched again to this or any other scene.`,
        type: 'is-info is-wide',
        hasIcon: true,
        id: 'heh',
        onConfirm: () => {
          ky.post('/api/files/unmatch', { json: { file_id: file.id } }).json().then(data => {
            this.replaceSceneInList(data)
          })
        }
      })
    },
    removeFile (file) {
      this.$buefy.dialog.confirm({
        title: 'Remove file',
        message: `You're about to remove file <strong>${file.filename}</strong> from <strong>disk</strong>.`,
        type: 'is-danger',
        hasIcon: true,
        onConfirm: async () => {
          const wasPlaying = this.currentPlayingFile && this.currentPlayingFile.id === file.id
          if (wasPlaying) {
            this.stopAndResetPlayer()
            await new Promise(resolve => setTimeout(resolve, 150))
          }
          try {
            const data = await ky.delete(`/api/files/file/${file.id}`).json()
            if (data && data.id) {
              this.replaceSceneInList(data)
            } else if (file.scene_id) {
              this.removeFileFromSceneList(file.scene_id, file.id)
            }
          } catch (e) {
            console.error('Failed to delete file:', e)
            this.$buefy.toast.open({ message: 'ファイルの削除に失敗しました', type: 'is-danger' })
          }
        }
      })
    },
    createThumbnail (file) {
      if (!file || !file.id || this.creatingThumbnailFileIds[file.id]) return
      this.$set(this.creatingThumbnailFileIds, file.id, true)
      const hasPending = Object.keys(this.creatingThumbnailFileIds).length > 1
      this.$buefy.toast.open({
        message: hasPending
          ? `${file.filename} のサムネイル作成をキューに追加しました`
          : `${file.filename} のサムネイルを作成しています...`,
        type: 'is-info',
        duration: 3000
      })

      this.thumbnailRequestChain = this.thumbnailRequestChain
        .catch(() => {})
        .then(async () => {
          try {
            const data = await ky.post(`/api_custom/thumbnail/generate/${file.id}`, {
              json: {},
              timeout: 600000
            }).json()
            if (data && Array.isArray(data.files)) {
              const ts = Date.now()
              data.files = data.files.map(f => (f && f.id === file.id ? { ...f, _thumbVersion: ts } : f))
              this.replaceSceneInList(data)
            }
            this.$buefy.toast.open({
              message: `${file.filename} のサムネイルを作成しました`,
              type: 'is-success'
            })
          } catch (e) {
            console.error('Failed to create thumbnail:', e)
            this.$buefy.toast.open({
              message: `${file.filename} のサムネイル作成に失敗しました`,
              type: 'is-danger'
            })
          } finally {
            this.$delete(this.creatingThumbnailFileIds, file.id)
          }
        })
    },
    deleteThumbnail (file) {
      this.$buefy.dialog.confirm({
        title: 'Delete thumbnail',
        message: `You're about to remove thumbnail <strong>${file.filename}</strong> from <strong>disk</strong>.`,
        type: 'is-danger',
        hasIcon: true,
        onConfirm: () => {
          ky.delete(`/api_custom/thumbnail/image/${file.id}`).json().then(data => {
            this.replaceSceneInList(data)
          })
        }
      })
    },
    resetProjection (file) {
      this.$buefy.dialog.confirm({
        title: 'Reset projection',
        message: 'Reset projection?',
        confirmText: 'OK',
        cancelText: 'Cancel',
        type: 'is-danger',
        hasIcon: true,
        onConfirm: () => {
          ky.post('/api_custom/files/resetprojection', { json: { file_id: file.id, projection: '' } }).json().then(data => {
            this.replaceSceneInList(data)
          })
        }
      })
    },
    resetFileName (scene, file) {
      this.$buefy.dialog.confirm({
        title: 'Reset filename',
        message: 'Reset the file name?',
        confirmText: 'OK',
        cancelText: 'Cancel',
        type: 'is-danger',
        hasIcon: true,
        onConfirm: () => {
          ky.post('/api_custom/files/resetname', { json: { file_id: file.id, scene_id: scene.scene_id } }).json().then(data => {
            this.replaceSceneInList(data)
          })
        }
      })
    },
    renameFile (file) {
      this.$buefy.dialog.prompt({
        title: 'Rename file',
        message: `Please input new filename for <strong>${file.filename}</strong>`,
        animation: 'fade',
        hasAnimation: false,
        type: 'is-danger',
        hasIcon: true,
        inputAttrs: {
          type: 'text',
          placeholder: 'new filename is...',
          value: file.filename
        },
        onConfirm: value => {
          ky.post('/api_custom/files/rename', { json: { file_id: file.id, filename: value } }).json().then(data => {
            this.replaceSceneInList(data)
          })
        }
      })
    },
    async setOverallRating (val) {
      this.$set(this.actor, 'star_rating', val)
      const updatedActor = Object.assign({}, this.actor)
      updatedActor.star_rating = val
      this.$store.commit('actorList/updateActor', updatedActor)
      try {
        await ky.post(`/api_custom/actor/ratings/${this.actor.id}`, {
          json: { star_rating: val }
        }).json()
      } catch (e) {
        console.error('Failed to save overall actor rating:', e)
      }
    },
    setRating (val) {
      ky.post(`/api/actor/rate/${this.actor.id}`, { json: { rating: val } })
      const updatedActor = Object.assign({}, this.actor)
      updatedActor.star_rating = val
      this.actor.star_rating = val
      this.$store.commit('actorList/updateActor', updatedActor)
    },
    setGalleryMode (mode) {
      this.galleryMode = mode
      this.carouselSlide = 0
    },
    applyUpdatedActorFromGallery (data) {
      if (!data || !data.id) return
      this.$store.commit('overlay/updateActorCollectionActor', data)
      this.$store.commit('actorList/updateActor', data)
      this.recordRecentCollectionActor(data)
      window.dispatchEvent(new CustomEvent('xbvr-actor-updated', { detail: data }))
    },
    async setGalleryMainImage () {
      if (!this.actor || !this.currentGalleryImageUrl || this.galleryActionBusy) return
      this.galleryActionBusy = true
      try {
        const data = await ky.post('/api/actor/setimage', {
          json: {
            actor_id: this.actor.id,
            url: this.currentGalleryImageUrl
          }
        }).json()
        this.applyUpdatedActorFromGallery(data)
        this.$buefy.toast.open({ message: 'Main Image を設定しました', type: 'is-success' })
      } catch {
        this.$buefy.toast.open({ message: 'Main Image の設定に失敗しました', type: 'is-danger' })
      } finally {
        this.galleryActionBusy = false
      }
    },
    async setGalleryFaceImage () {
      if (!this.actor || !this.currentGalleryImageUrl || this.galleryActionBusy) return
      this.galleryActionBusy = true
      try {
        const data = await ky.post('/api_custom/actor/setfaceimage', {
          json: {
            actor_id: this.actor.id,
            url: this.currentGalleryImageUrl
          }
        }).json()
        this.applyUpdatedActorFromGallery(data)
        this.$buefy.toast.open({ message: 'Face Image を設定しました', type: 'is-success' })
      } catch {
        this.$buefy.toast.open({ message: 'Face Image の設定に失敗しました', type: 'is-danger' })
      } finally {
        this.galleryActionBusy = false
      }
    },
    async deleteGalleryImage () {
      if (!this.actor || !this.canDeleteCurrentGalleryImage || this.galleryActionBusy) return
      this.galleryActionBusy = true
      try {
        const data = await ky.delete('/api/actor/delimage', {
          json: {
            actor_id: this.actor.id,
            url: this.currentGalleryImageUrl
          }
        }).json()
        this.applyUpdatedActorFromGallery(data)
        this.$nextTick(() => {
          if (this.galleryImages.length === 0) {
            this.carouselSlide = 0
          } else if (this.carouselSlide >= this.galleryImages.length) {
            this.carouselSlide = this.galleryImages.length - 1
          }
        })
        this.$buefy.toast.open({ message: '画像を削除しました', type: 'is-success' })
      } catch {
        this.$buefy.toast.open({ message: '画像の削除に失敗しました', type: 'is-danger' })
      } finally {
        this.galleryActionBusy = false
      }
    },
    selectGallerySlide (idx) {
      this.carouselSlide = idx
      this.scrollToActiveIndicator(idx)
    },
    toggleGallery () {
      this.activeMedia = this.activeMedia === 0 ? 1 : 0
    },
    onGalleryWheel (event) {
      if (event.deltaY > 0) {
        this.handleRightArrow()
      } else if (event.deltaY < 0) {
        this.handleLeftArrow()
      }
    },
    handleLeftArrow () {
      if (this.activeMedia === 0 && this.carouselSlide > 0) {
        this.carouselSlide -= 1
        this.scrollToActiveIndicator(this.carouselSlide)
      }
    },
    handleRightArrow () {
      if (this.activeMedia === 0 && this.carouselSlide < this.galleryImages.length - 1) {
        this.carouselSlide += 1
        this.scrollToActiveIndicator(this.carouselSlide)
      }
    },
    scrollToActiveIndicator (value) {
      this.$nextTick(() => {
        const container = this.$refs.galleryThumbsRef
        if (!container) return
        const active = container.children[value]
        if (active) {
          container.scrollTo({
            left: active.offsetLeft - container.clientWidth / 2 + active.clientWidth / 2,
            behavior: 'smooth'
          })
        }
      })
    },
    showCastHoverPreview (ev, castActor) {
      if (!castActor || !ev || !ev.currentTarget) return
      const rect = ev.currentTarget.getBoundingClientRect()
      const previewW = 168
      const previewH = 200
      let left = rect.left + rect.width / 2 - previewW / 2
      left = Math.max(8, Math.min(window.innerWidth - previewW - 8, left))
      let top = rect.top - previewH - 10
      if (top < 8) {
        top = rect.bottom + 10
      }
      this.castHoverPreview = {
        actor: castActor,
        left,
        top
      }
    },
    hideCastHoverPreview () {
      this.castHoverPreview = null
    },
    getSceneCastActors (scene) {
      if (!scene || !Array.isArray(scene.cast)) return []
      return scene.cast.filter(c => c && !(c.name || '').startsWith('aka:'))
    },
    async openCastActor (castActor) {
      this.castHoverPreview = null
      if (!castActor || !castActor.id) return
      if (this.actor && castActor.id === this.actor.id) return
      try {
        const fresh = await ky.get(`/api/actor/${castActor.id}`).json()
        if (fresh && fresh.id) {
          this.$store.commit('overlay/showActorCollection', { actor: fresh })
          return
        }
      } catch (e) {
        // fallback to existing cast object
      }
      this.$store.commit('overlay/showActorCollection', { actor: castActor })
    },
    selectActorFromRail (targetActor) {
      if (!targetActor || (this.actor && targetActor.id === this.actor.id)) return
      this.$store.commit('overlay/showActorCollection', { actor: targetActor })
    },
    scrollActorRail (delta) {
      const el = this.$refs.actorRailListRef
      if (!el) return
      el.scrollBy({ top: delta, behavior: 'smooth' })
    },
    onActorRailWheel (e) {
      if (!e || e.deltaY === 0) return
      const now = Date.now()
      if (this._actorRailWheelLastAt && now - this._actorRailWheelLastAt < 80) {
        return
      }
      this._actorRailWheelLastAt = now
      if (e.deltaY > 0) {
        this.nextActor()
      } else {
        this.prevActor()
      }
    },
    scrollActiveActorIntoView () {
      this.$nextTick(() => {
        const container = this.$refs.actorRailListRef
        if (!container) return
        const active = container.querySelector('.actor-rail-item.is-active')
        if (active) {
          container.scrollTo({
            top: active.offsetTop - container.clientHeight / 2 + active.clientHeight / 2,
            behavior: 'smooth'
          })
        }
      })
    },
    nextActor () {
      const data = this.nextActorObj
      if (data !== null) {
        this.$store.commit('overlay/showActorCollection', { actor: data })
      }
    },
    prevActor () {
      const data = this.prevActorObj
      if (data !== null) {
        this.$store.commit('overlay/showActorCollection', { actor: data })
      }
    },
    close () {
      this.$store.commit('overlay/hideActorCollection')
    }
  }
}
</script>

<style lang="less" scoped>
.actor-collection-modal {
  width: 97vw;
  max-width: 97vw;
  height: 96vh;
  max-height: 96vh;
  display: flex;
  flex-direction: row;
  align-items: stretch;
  border-radius: 8px;
  overflow: hidden;
  background: transparent;
}

.actor-collection-modal .modal-card-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 0.45rem 0.7rem;
  overflow: hidden;
  border-radius: 0;
}

.left-pane-inner {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-right: 0.4rem;
  gap: 0.3rem;
}

.left-pane-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.player-tab-panel {
  flex: 1;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  background: #181a20;
  border: 1px solid #353945;
  border-radius: 8px;
  padding: 0.3rem;
}

.player-empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #9ca3af;
  font-size: 0.9rem;
}

.media-switcher-bar {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 0.4rem;
}

.media-switcher-left {
  display: flex;
  align-items: center;
  min-width: 0;
}

.media-switcher-right {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 0.35rem;
}

.detail-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid #4b5563;
  background: #232732;
  color: #e5e7eb;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.detail-toggle-btn:hover {
  background: #2f3544;
  border-color: #6b7280;
  color: #ffffff;
}

.detail-toggle-btn.is-collapsed,
.detail-toggle-btn.double-angle-btn.is-active {
  background: #7957d5;
  border-color: #8b6ce0;
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(121, 87, 213, 0.45);
}

.detail-toggle-btn.is-collapsed:hover,
.detail-toggle-btn.double-angle-btn.is-active:hover {
  background: #8b6ce0;
  border-color: #a78bfa;
  color: #ffffff;
}

.media-switcher-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px;
  background: #1b1e25;
  border: 1px solid #353945;
  border-radius: 8px;
}

.media-switch-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 4px 15px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: #9ca3af;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.media-switch-btn:hover {
  color: #ffffff;
  background: #272b36;
}

.media-switch-btn.is-active {
  background: #7957d5;
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(121, 87, 213, 0.45);
}

.media-count-badge {
  font-size: 0.72rem;
  padding: 0 6px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.25);
  color: inherit;
}

.media-playing-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #48c774;
  box-shadow: 0 0 6px #48c774;
}

.gallery-wrapper {
  flex: 1;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  background: #181a20;
  border-radius: 8px;
  padding: 0.6rem;
  border: 1px solid #353945;
}

.gallery-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-shrink: 0;
  gap: 0.5rem;
}

.gallery-mode-pills {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.gallery-mode-btn {
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
  background: #272a34;
  border: 1px solid #3e4352;
  color: #cbd5e1;
  transition: all 0.15s ease;
}

.gallery-mode-btn:hover {
  background: #333846;
  color: #ffffff;
}

.gallery-mode-btn.is-active {
  background: #7957d5;
  border-color: #8b6ce0;
  color: #ffffff;
}

.gallery-counter {
  font-size: 0.78rem;
  font-weight: 600;
  color: #9ca3af;
  background: #22252d;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid #353945;
}

.gallery-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #111318;
  border-radius: 6px;
  overflow: hidden;
}

.gallery-main-img {
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  object-fit: contain;
  display: block;
}

.gallery-stage-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 36px;
  height: 54px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(24, 26, 32, 0.72);
  color: #ffffff;
  font-size: 18px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s ease;
}

.gallery-stage-nav:hover:not(:disabled) {
  background: rgba(121, 87, 213, 0.9);
}

.gallery-stage-nav:disabled {
  opacity: 0.25;
  cursor: default;
}

.gallery-stage-nav.is-left {
  left: 8px;
}

.gallery-stage-nav.is-right {
  right: 8px;
}

.gallery-edge-dock {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border-radius: 14px;
  background: rgba(13, 19, 27, 0.58);
  border: 1px solid rgba(148, 163, 184, 0.28);
  backdrop-filter: blur(8px);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.42);
}

.gallery-dock-btn {
  width: 36px;
  height: 36px;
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

.gallery-dock-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
  border-color: rgba(148, 163, 184, 0.35);
  color: #ffffff;
}

.gallery-dock-btn.is-active {
  color: #00e5ff;
  background: rgba(0, 229, 255, 0.16);
  border-color: rgba(0, 229, 255, 0.75);
  box-shadow: 0 0 10px rgba(0, 229, 255, 0.28);
  transform: scale(1.04);
}

.gallery-dock-btn.is-danger:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.25);
  border-color: rgba(239, 68, 68, 0.65);
  color: #fecaca;
}

.gallery-dock-btn:disabled {
  opacity: 0.32;
  cursor: not-allowed;
}

.gallery-thumbs {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  padding: 4px 2px;
  background: #22252d;
  border-radius: 6px;
  border: 1px solid #353945;
}

.gallery-thumb-item {
  flex-shrink: 0;
  width: 68px;
  height: 68px;
  border-radius: 5px;
  overflow: hidden;
  cursor: pointer;
  border: 2px solid transparent;
  opacity: 0.65;
  transition: opacity 0.15s ease, border-color 0.15s ease, transform 0.15s ease;
}

.gallery-thumb-item:hover {
  opacity: 0.95;
}

.gallery-thumb-item.is-active {
  border-color: #8b6ce0;
  opacity: 1;
}

.gallery-thumb-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.right-pane-inner {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  padding-left: 0.5rem;
}

.gallery-toolbar {
  display: flex;
  justify-content: center;
  margin-bottom: 0.5rem;
}

.player-container {
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.player-container.is-double-angle {
  flex-direction: row;
  gap: 0;
}

.player-container.is-resizing {
  user-select: none;
  cursor: col-resize;
}

.double-angle-splitter {
  width: 10px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: col-resize;
  touch-action: none;
}

.double-angle-splitter-handle {
  width: 4px;
  height: 48px;
  border-radius: 999px;
  background: #475569;
  transition: background 0.14s ease, height 0.14s ease;
}

.double-angle-splitter:hover .double-angle-splitter-handle,
.player-container.is-resizing .double-angle-splitter-handle {
  background: #00a8e1;
  height: 64px;
}

.double-angle-ratio-group {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.double-angle-ratio-btn {
  padding: 0 0.45rem;
  font-variant-numeric: tabular-nums;
}

.double-angle-ratio-btn.is-active {
  background: #00a8e1;
  border-color: #38bdf8;
  color: #ffffff;
}

.player-slot {
  flex: 1;
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.player-footer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.player-footer-right {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  flex-shrink: 0;
}

.player-file-switcher {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  flex-shrink: 0;
}

.player-file-switcher .button.is-current-file {
  font-weight: 700;
  box-shadow: 0 0 0 2px rgba(121, 87, 213, 0.7);
}

.player-scene-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.player-playing-file-row {
  display: flex;
  align-items: center;
  min-width: 0;
}

.player-playing-tag {
  max-width: 100%;
  overflow: hidden;
  background: #232732 !important;
  color: #d1d5db !important;
  border: 1px solid #353945;
  font-size: 0.72rem;
  height: auto;
  padding: 0.22rem 0.55rem;
  display: inline-flex;
  align-items: center;
}

.player-playing-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.play-all-btn.is-active {
  background: #7957d5;
  border-color: #8b6ce0;
}

.actor-header-slot {
  position: relative;
  z-index: 30;
  flex-shrink: 0;
  margin-bottom: 0.5rem;
}

.actor-header {
  position: relative;
  z-index: 20;
  padding: 0.75rem;
  background: #22252d;
  border: 1px solid #353945;
  border-radius: 8px;
  color: #e6e8ef;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  transition: padding 0.2s ease, box-shadow 0.2s ease;
}

.actor-header.is-compact {
  padding: 0.45rem 0.65rem;
}

.actor-header.is-header-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: auto;
  z-index: 30;
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.65);
}

.actor-header-layout {
  display: flex;
  align-items: flex-start;
  gap: 0.85rem;
}

.actor-avatar {
  width: 118px;
  height: 142px;
  object-fit: cover;
  object-position: top center;
  border-radius: 6px;
  display: block;
  transition: width 0.2s ease, height 0.2s ease;
}

.actor-header.is-compact .actor-avatar {
  width: 64px;
  height: 64px;
}

.actor-rating-genres-collapse {
  max-height: 320px;
  opacity: 1;
  overflow: hidden;
  transition: max-height 0.2s ease, opacity 0.18s ease;
}

.actor-rating-genres-collapse.is-collapsed {
  max-height: 0;
  opacity: 0;
  pointer-events: none;
}

.actor-header-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.actor-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: nowrap;
}

.actor-name-wrap {
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
  flex: 1;
  min-width: 0;
  flex-wrap: nowrap;
  overflow: hidden;
}

.actor-name {
  font-size: 1.25rem;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  flex-shrink: 1;
}

.actor-furigana {
  font-size: 0.9rem;
  color: #9ca3af;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  flex-shrink: 999;
}

.actor-top-right {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: nowrap;
  flex-shrink: 0;
}

.overall-rating-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 3px 9px;
  border-radius: 6px;
  background: rgba(244, 63, 94, 0.14);
  border: 1px solid rgba(244, 63, 94, 0.35);
}

.overall-label {
  font-size: 0.78rem;
  font-weight: 700;
  color: #fda4af;
}

.overall-rating-pill ::v-deep .vue-star-rating-rating-text {
  color: #fecdd3;
  font-size: 0.8rem;
  font-weight: 700;
}

.overall-reset-icon {
  cursor: pointer;
  color: #fda4af;
  opacity: 0.75;
}

.overall-reset-icon:hover {
  opacity: 1;
}

.actor-fav-btns {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.actor-fav-btns ::v-deep .button.is-dark.is-outlined {
  color: #d1d5db;
  border-color: #4b5563;
  background: transparent;
}

.actor-fav-btns ::v-deep .button.is-dark.is-outlined:hover {
  color: #fff;
  background: #374151;
}

.actor-stats-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.actor-stat-pill {
  font-size: 0.75rem;
  padding: 1px 8px;
  border-radius: 4px;
  background: #272a34;
  border: 1px solid #353945;
  color: #d1d5db;
}

.actor-body-pill {
  display: inline-flex;
  align-items: baseline;
  gap: 0.25rem;
}

.actor-cup-letter {
  font-size: 0.98rem;
  font-weight: 800;
  color: #ec4899;
  line-height: 1;
}

.actor-cup-suffix {
  font-size: 0.72rem;
  color: #e2e8f0;
  margin-right: 0.25rem;
}

.actor-body-sizes {
  font-size: 0.75rem;
  color: #d1d5db;
  font-variant-numeric: tabular-nums;
}

.actor-avatar-wrapper {
  position: relative;
}

.actor-hover-tooltip {
  position: absolute;
  z-index: 50;
  top: 0;
  left: 100%;
  width: 300px;
  background-color: white;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
  padding: 8px;
  pointer-events: none;
}

.actor-hover-tooltip img {
  max-width: 100%;
  height: auto;
  display: block;
}

.scenes-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0.5rem;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.scenes-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 0.25rem;
}

.scene-group-card {
  border: 1px solid #353945;
  border-radius: 8px;
  margin-bottom: 0.85rem;
  background: #22252d;
  color: #e6e8ef;
  overflow: hidden;
}

.scene-group-card.is-selected {
  border-color: #7957d5;
  box-shadow: 0 0 0 1px rgba(121, 87, 213, 0.4);
}

.scene-group-header {
  display: flex;
  align-items: flex-start;
  padding: 0.75rem;
  background: #272a34;
  border-bottom: 1px solid #353945;
  cursor: pointer;
  gap: 0.9rem;
}

.scene-header-left-col {
  width: 162px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.scene-header-thumb-wrap {
  width: 162px;
  height: 94px;
  border-radius: 6px;
  overflow: hidden;
  background: #181a20;
}

.scene-overall-row {
  display: flex;
  align-items: center;
  gap: 0.3rem;
}

.scene-overall-text {
  font-size: 0.78rem;
  font-weight: 700;
  color: #d1d5db;
}

.scene-overall-row ::v-deep .vue-star-rating-rating-text {
  color: #d1d5db;
  font-size: 0.78rem;
  font-weight: 700;
}

.scene-header-cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.scene-header-cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #6b7280;
}

.scene-header-right-col {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.scene-header-top-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.65rem;
}

.scene-header-title {
  font-weight: 700;
  font-size: 0.96rem;
  color: #ffffff;
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  flex: 1;
  min-width: 0;
}

.scene-header-date-id {
  flex-shrink: 0;
  text-align: right;
  font-size: 0.76rem;
  line-height: 1.3;
  color: #9ca3af;
}

.scene-header-bottom-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
}

.play-all-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  background: #5b6be1;
  color: #fff;
  border: 1px solid #7180ee;
  border-radius: 4px;
  padding: 0.28rem 0.75rem;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
}

.play-all-btn:hover {
  background: #4f5fd6;
}

.scene-header-actions-bar {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  flex-wrap: wrap;
}

.scene-header-actions-bar ::v-deep .button.is-dark.is-outlined {
  color: #d1d5db;
  border-color: #4b5563;
  background: transparent;
}

.scene-header-actions-bar ::v-deep .button.is-dark.is-outlined:hover {
  color: #fff;
  background: #374151;
}

.scene-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #323640;
  color: #d1d5db;
  border: 1px solid #454a57;
  border-radius: 4px;
  padding: 0.28rem 0.45rem;
  cursor: pointer;
}

.scene-icon-btn:hover {
  background: #424754;
  color: #fff;
}

.spec-badges {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.spec-badge {
  font-size: 0.72rem;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid;
  line-height: 1.35;
}

.spec-badge.is-res {
  color: #facc15;
  border-color: #ca8a04;
  background: rgba(234, 179, 8, 0.12);
}

.spec-badge.is-codec {
  color: #c084fc;
  border-color: #9333ea;
  background: rgba(168, 85, 247, 0.12);
}

.spec-badge.is-proj {
  color: #2dd4bf;
  border-color: #0d9488;
  background: rgba(20, 184, 166, 0.12);
}

.scene-files-body {
  padding: 0.25rem 0.75rem 0.5rem;
  background: #1f222a;
}

.file-table-header {
  display: grid;
  grid-template-columns: 36px minmax(180px, 1fr) 74px 72px auto;
  gap: 0.5rem;
  padding: 0.35rem 0.4rem;
  font-size: 0.75rem;
  color: #9ca3af;
  border-bottom: 1px solid #323642;
}

.file-table-row {
  padding: 0.55rem 0.4rem;
  border-bottom: 1px solid #2b2f3a;
}

.file-row-main {
  display: grid;
  grid-template-columns: 36px minmax(180px, 1fr) 74px 72px auto;
  gap: 0.5rem;
  align-items: center;
}

.file-table-row:last-child {
  border-bottom: none;
}

.file-table-row.is-playing {
  background-color: rgba(121, 87, 213, 0.18);
  border-radius: 4px;
}

.col-play {
  padding-top: 2px;
}

.col-name {
  min-width: 0;
}

.file-name-text {
  font-weight: 600;
  font-size: 0.85rem;
  color: #f3f4f6;
  overflow-wrap: break-word;
}

.file-meta-sub {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-top: 2px;
}

.file-path-text {
  font-size: 0.74rem;
  color: #9ca3af;
  overflow-wrap: break-word;
}

.col-duration,
.col-size {
  font-size: 0.82rem;
  color: #d1d5db;
  white-space: nowrap;
}

.col-actions,
.col-actions-head {
  display: flex;
  justify-content: flex-end;
}

.file-row-previews {
  margin-top: 0.45rem;
  padding-left: 42px;
}

.file-actions-group {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  flex-wrap: nowrap;
}

.file-actions-group .button.is-dark.is-outlined {
  color: #d1d5db;
  border-color: #4b5563;
  background: transparent;
}

.file-actions-group .button.is-dark.is-outlined:hover {
  color: #fff;
  background: #374151;
}

.actor-rail {
  width: 96px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: #1b1e25;
  border: 1px solid #353945;
  border-left: none;
  border-radius: 0 8px 8px 0;
  overflow: hidden;
  user-select: none;
}

.actor-rail-scroll-btn {
  height: 28px;
  flex-shrink: 0;
  border: none;
  background: #252933;
  color: #cbd5e1;
  font-size: 11px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s ease, color 0.15s ease;
}

.actor-rail-scroll-btn:hover {
  background: #7957d5;
  color: #ffffff;
}

.actor-rail-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px 4px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  scrollbar-width: thin;
  scrollbar-color: #4b5563 transparent;
}

.actor-rail-list::-webkit-scrollbar {
  width: 4px;
}

.actor-rail-list::-webkit-scrollbar-thumb {
  background: #4b5563;
  border-radius: 4px;
}

.actor-rail-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 5px 3px;
  border-radius: 6px;
  cursor: pointer;
  border: 1px solid transparent;
  opacity: 0.72;
  transition: all 0.15s ease;
}

.actor-rail-item:hover {
  opacity: 1;
  background: #272b36;
}

.actor-rail-item.is-active {
  opacity: 1;
  background: rgba(121, 87, 213, 0.24);
  border-color: #8b6ce0;
}

.actor-rail-face {
  width: 68px;
  height: 68px;
  object-fit: cover;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.35);
  display: block;
}

.actor-rail-item.is-active .actor-rail-face {
  border: 2px solid #a78bfa;
}

.actor-rail-name {
  width: 100%;
  font-size: 11px;
  line-height: 1.2;
  color: #d1d5db;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.actor-rail-item.is-active .actor-rail-name {
  color: #ffffff;
  font-weight: 700;
}

.actor-stats-row .actor-enrich-btn {
  height: 24px;
  padding: 0 7px;
  border-color: #3f4451;
}

.actor-body-edit-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  padding: 6px 10px;
  border-radius: 6px;
  background: rgba(20, 23, 31, 0.9);
  border: 1px solid #353945;
}

.body-edit-field {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.76rem;
  color: #cbd5e1;
}

.body-edit-input {
  width: 58px;
  height: 26px;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid #3f4451;
  background: #0f131a;
  color: #f8fafc;
  font-size: 0.78rem;
}

.body-edit-input.is-cup {
  width: 48px;
  text-transform: uppercase;
}

.actor-delete-btn:hover {
  background: #dc2626 !important;
  border-color: #ef4444 !important;
  color: #ffffff !important;
}

.delete-actor-modal {
  z-index: 60 !important;
}

.delete-actor-card {
  width: 520px;
  max-width: 92vw;
  background: #1b1e26;
  border: 1px solid #353945;
  border-radius: 10px;
  overflow: hidden;
}

.delete-actor-head {
  background: #14171f;
  border-bottom: 1px solid #2c303b;
  padding: 14px 18px;
}

.delete-actor-body {
  background: #1b1e26;
  padding: 18px;
}

.delete-actor-foot {
  background: #14171f;
  border-top: 1px solid #2c303b;
  padding: 12px 18px;
  justify-content: flex-end;
  gap: 8px;
}

.delete-mode-option {
  border: 1px solid #323746;
  background: #232732;
  border-radius: 8px;
  padding: 12px 14px;
  margin-bottom: 10px;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.delete-mode-option:hover {
  border-color: #4b5563;
}

.delete-mode-option.is-selected {
  border-color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
}

.delete-mode-desc {
  margin-top: 6px;
  margin-left: 24px;
  font-size: 12.5px;
  line-height: 1.45;
  color: #cbd5e1;
}

.delete-mode-summary {
  margin-top: 6px;
  margin-left: 24px;
  font-size: 12px;
  font-weight: 600;
  color: #fca5a5;
}

.scene-pagination-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  margin-bottom: 10px;
  background: #1b1e28;
  border: 1px solid #2e3342;
  border-radius: 6px;
}

.scene-pagination-bar.is-bottom {
  margin-top: 10px;
  margin-bottom: 0;
}

.scene-page-btn {
  min-width: 28px;
  height: 26px;
  padding: 0 8px;
  font-size: 12px;
  color: #cbd5e1;
  background: #252a38;
  border: 1px solid #394155;
  border-radius: 4px;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.scene-page-btn:hover:not(:disabled) {
  background: #333a4e;
  border-color: #64748b;
}

.scene-page-btn.is-active {
  color: #fff;
  background: #6366f1;
  border-color: #818cf8;
  font-weight: 600;
}

.scene-page-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.scene-page-info {
  margin-left: auto;
  font-size: 12px;
  color: #94a3b8;
}

.scene-cast-faces {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.scene-cast-face-btn {
  width: 44px;
  height: 44px;
  padding: 0;
  border: 2px solid #3c4355;
  border-radius: 999px;
  overflow: hidden;
  background: #171a22;
  cursor: pointer;
  transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.scene-cast-face-btn:hover {
  transform: scale(1.08);
  border-color: #818cf8;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
}

.scene-cast-face-btn.is-current {
  border-color: #f43f5e;
  box-shadow: 0 0 0 1px rgba(244, 63, 94, 0.55);
}

.scene-cast-face-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center top;
}

.scene-cast-hover-preview {
  position: fixed;
  z-index: 90;
  width: 168px;
  padding: 6px;
  border-radius: 10px;
  background: rgba(17, 21, 30, 0.96);
  border: 1px solid rgba(129, 140, 248, 0.65);
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.6);
  pointer-events: none;
}

.scene-cast-hover-preview img {
  display: block;
  width: 100%;
  height: 160px;
  object-fit: cover;
  object-position: center top;
  border-radius: 7px;
  background: #11151e;
}

.scene-cast-hover-name {
  margin-top: 5px;
  font-size: 12px;
  font-weight: 700;
  color: #f8fafc;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
