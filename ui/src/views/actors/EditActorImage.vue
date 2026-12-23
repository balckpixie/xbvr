<template>
  <div class="modal is-active">
    <GlobalEvents
      :filter="e => !['INPUT', 'TEXTAREA'].includes(e.target.tagName)"
      @keyup.esc="close"
      @keyup.s="save"
      @keydown.left="prevSlide"
      @keydown.right="nextSlide"
    />

    <div class="modal-background" @click="close"></div>

    <div class="modal-card edit-actor-image-modal">
      <header class="modal-card-head">
        <div class="modal-head-left">
          <p class="modal-card-title">{{ $t('Edit actor Image') }} - {{ actor.name }}</p>
          <div class="view-mode-pills">
            <button
              type="button"
              class="view-mode-btn"
              :class="{ 'is-active': viewMode === 'integrated' }"
              @click="viewMode = 'integrated'"
            >
              <b-icon pack="mdi" icon="view-split-vertical" size="is-small" />
              <span>Actor &amp; Search</span>
            </button>
            <button
              type="button"
              class="view-mode-btn"
              :class="{ 'is-active': viewMode === 'urls' }"
              @click="viewMode = 'urls'"
            >
              <b-icon pack="mdi" icon="format-list-bulleted" size="is-small" />
              <span>{{ $t('Images') }} ({{ images.length }})</span>
            </button>
          </div>
        </div>
        <button class="delete" @click="close" aria-label="close"></button>
      </header>

      <section class="modal-card-body">
        <!-- 統合ビュー (左: Actor画像 & 操作 / 右: 画像検索) -->
        <div v-show="viewMode === 'integrated'" class="integrated-layout">
          <!-- 左ペイン: Actor 画像表示エリア & SetMain / SetFace / Delete -->
          <div class="left-actor-pane">
            <div class="pane-section-header">
              <div class="pane-title-group">
                <span class="pane-badge is-actor">ACTOR</span>
                <span class="pane-title">{{ $t('Actor') }}</span>
                <span v-if="images.length > 0" class="pane-counter">{{ carouselSlide + 1 }} / {{ images.length }}</span>
              </div>
              <div class="actor-action-btns">
                <button
                  type="button"
                  class="action-btn is-accent"
                  :disabled="!currentSlideUrl"
                  @click="changeActorImage()"
                  title="現在の画像を Main Image に設定"
                >
                  <b-icon pack="mdi" icon="account-box" size="is-small" />
                  <span>{{ $t('Set Main') }}</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-accent"
                  :disabled="!currentSlideUrl"
                  @click="changeActorFaceImage()"
                  title="現在の画像を Face Image に設定"
                >
                  <b-icon pack="mdi" icon="face-recognition" size="is-small" />
                  <span>{{ $t('Set Face') }}</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-danger"
                  :disabled="!currentSlideUrl"
                  @click="deleteActorImage()"
                  title="現在の画像を削除"
                >
                  <b-icon pack="mdi" icon="delete-outline" size="is-small" />
                  <span>{{ $t('Delete') }}</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-warning"
                  :disabled="brokenImageUrls.length === 0 || isDeletingBroken || isCheckingBroken"
                  @click="deleteBrokenImages()"
                  title="リンクが切れている画像を一括削除"
                >
                  <b-icon
                    pack="mdi"
                    :icon="(isDeletingBroken || isCheckingBroken) ? 'loading' : 'image-broken-variant'"
                    size="is-small"
                    :custom-class="(isDeletingBroken || isCheckingBroken) ? 'mdi-spin' : ''"
                  />
                  <span>リンク切れ削除<template v-if="brokenImageUrls.length > 0"> ({{ brokenImageUrls.length }})</template></span>
                </button>
              </div>
            </div>

            <div class="left-pane-body">
              <!-- 左側: 現在の Main / Face プレビュー（上下配置） -->
              <div class="current-images-preview">
                <div class="preview-card">
                  <div class="preview-label">{{ $t('Main Image') }}</div>
                  <div class="preview-img-box">
                    <img v-if="actor.image_url" :src="actor.image_url" alt="Main Image" />
                    <span v-else class="preview-empty">未設定</span>
                  </div>
                </div>
                <div class="preview-card">
                  <div class="preview-label">{{ $t('Face Image') }}</div>
                  <div class="preview-img-box">
                    <img v-if="actor.face_image_url" :src="actor.face_image_url" alt="Face Image" />
                    <span v-else class="preview-empty">未設定</span>
                  </div>
                </div>
              </div>

              <!-- 右側: メイン画像ステージ & サムネイルストリップ -->
              <div class="actor-gallery-area">
                <div v-if="images.length > 0" class="actor-stage" @wheel.prevent="onStageWheel">
                  <button
                    type="button"
                    class="stage-nav-btn is-left"
                    :disabled="carouselSlide <= 0"
                    @click="prevSlide"
                    aria-label="Previous image"
                  >
                    &#10094;
                  </button>
                  <img
                    :src="getImageURL(currentSlideUrl, '700,fit')"
                    class="stage-main-img"
                    alt="Actor Image"
                  />
                  <button
                    type="button"
                    class="stage-nav-btn is-right"
                    :disabled="carouselSlide >= images.length - 1"
                    @click="nextSlide"
                    aria-label="Next image"
                  >
                    &#10095;
                  </button>
                </div>
                <div v-else class="actor-stage is-empty">
                  <b-icon pack="mdi" icon="image-off-outline" size="is-large" class="mb-2" />
                  <span>登録されている画像はありません。右側の Search から追加できます。</span>
                </div>

                <!-- サムネイルストリップ -->
                <div v-if="images.length > 0" class="actor-thumbs" ref="actorThumbsRef">
                  <div
                    v-for="(imgUrl, i) in images"
                    :key="`${imgUrl}-${i}`"
                    class="actor-thumb-item"
                    :class="{ 'is-active': carouselSlide === i, 'is-broken': isBrokenImage(imgUrl) }"
                    @click="selectSlide(i)"
                  >
                    <span v-if="isBrokenImage(imgUrl)" class="thumb-broken-badge" title="リンク切れ">!</span>
                    <vue-load-image>
                      <img slot="image" :src="getIndicatorURL(i)" alt="Thumb" />
                      <img slot="preloader" src="/ui/images/blank.png" alt="Loading" />
                      <img slot="error" src="/ui/images/blank_female_profile.png" alt="Error" />
                    </vue-load-image>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 右ペイン: 画像検索 / 顔切り出しエリア -->
          <div class="right-search-pane">
            <div class="pane-section-header">
              <div class="pane-title-group">
                <div class="right-tab-pills">
                  <button
                    type="button"
                    class="right-tab-btn"
                    :class="{ 'is-active': rightTab === 'search' }"
                    @click="switchRightTab('search')"
                  >
                    <b-icon pack="mdi" icon="magnify" size="is-small" />
                    <span>{{ $t('Search') }}</span>
                    <span v-if="getImages.length > 0" class="tab-count-badge">{{ getImages.length }}</span>
                  </button>
                  <button
                    type="button"
                    class="right-tab-btn"
                    :class="{ 'is-active': rightTab === 'faceCrop' }"
                    @click="switchRightTab('faceCrop')"
                  >
                    <b-icon pack="mdi" icon="face-recognition" size="is-small" />
                    <span>Face Crop</span>
                    <span v-if="faceCropCandidates.length > 0" class="tab-count-badge">{{ faceCropCandidates.length }}</span>
                  </button>
                  <button
                    type="button"
                    class="right-tab-btn"
                    :class="{ 'is-active': rightTab === 'bodyCrop' }"
                    @click="switchRightTab('bodyCrop')"
                  >
                    <b-icon pack="mdi" icon="human" size="is-small" />
                    <span>Body Crop</span>
                    <span v-if="bodyCropCandidates.length > 0" class="tab-count-badge">{{ bodyCropCandidates.length }}</span>
                  </button>
                </div>
              </div>

              <div v-if="rightTab === 'search'" class="search-action-btns">
                <button
                  type="button"
                  class="action-btn is-accent"
                  :disabled="SelectMultipleImage.length !== 1"
                  @click="setActorImage()"
                >
                  <b-icon pack="mdi" icon="account-box" size="is-small" />
                  <span>{{ $t('Set Main') }}</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-accent"
                  :disabled="SelectMultipleImage.length !== 1"
                  @click="setActorFaceImage()"
                >
                  <b-icon pack="mdi" icon="face-recognition" size="is-small" />
                  <span>{{ $t('Set Face') }}</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-success"
                  :disabled="SelectMultipleImage.length === 0"
                  @click="addActorImages()"
                >
                  <b-icon pack="mdi" icon="image-plus" size="is-small" />
                  <span>{{ $t('Add Images') }}<template v-if="SelectMultipleImage.length > 0"> ({{ SelectMultipleImage.length }})</template></span>
                </button>
                <button
                  type="button"
                  class="action-btn is-neutral"
                  :disabled="selectableFilteredSearchImages.length === 0"
                  @click="selectAllFilteredSearchImages()"
                  title="表示中の画像をすべて選択"
                >
                  <b-icon pack="mdi" icon="select-all" size="is-small" />
                  <span>Select All</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-neutral"
                  :disabled="SelectMultipleImage.length === 0"
                  @click="resetSelection"
                >
                  <span>{{ $t('Clear') }}</span>
                </button>
              </div>

              <div v-else-if="rightTab === 'faceCrop'" class="search-action-btns">
                <button
                  type="button"
                  class="action-btn is-accent"
                  :disabled="!selectedFaceCrop || isSavingFaceCrop"
                  @click="setCroppedFaceImage()"
                >
                  <b-icon
                    pack="mdi"
                    :icon="isSavingFaceCrop ? 'loading' : 'face-recognition'"
                    size="is-small"
                    :custom-class="isSavingFaceCrop ? 'mdi-spin' : ''"
                  />
                  <span>{{ $t('Set Face') }}</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-primary-solid"
                  :disabled="isDetectingFaces"
                  @click="loadAndDetectFaces(true)"
                >
                  <b-icon
                    pack="mdi"
                    :icon="isDetectingFaces ? 'loading' : 'refresh'"
                    size="is-small"
                    :custom-class="isDetectingFaces ? 'mdi-spin' : ''"
                  />
                  <span>{{ isDetectingFaces ? '検出中...' : '再検出' }}</span>
                </button>
              </div>

              <div v-else class="search-action-btns">
                <button
                  type="button"
                  class="action-btn is-accent"
                  :disabled="selectedBodyCrops.length !== 1 || isSavingBodyCrop"
                  @click="setCroppedMainImage()"
                >
                  <b-icon
                    pack="mdi"
                    :icon="isSavingBodyCrop ? 'loading' : 'account-box'"
                    size="is-small"
                    :custom-class="isSavingBodyCrop ? 'mdi-spin' : ''"
                  />
                  <span>{{ $t('Set Main') }}</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-success"
                  :disabled="selectedBodyCrops.length === 0 || isSavingBodyCrop"
                  @click="addCroppedBodyImages()"
                >
                  <b-icon pack="mdi" icon="image-plus" size="is-small" />
                  <span>{{ $t('Add Images') }}<template v-if="selectedBodyCrops.length > 0"> ({{ selectedBodyCrops.length }})</template></span>
                </button>
                <button
                  type="button"
                  class="action-btn is-neutral"
                  :disabled="selectedBodyCropIds.length === 0"
                  @click="selectedBodyCropIds = []"
                >
                  <span>{{ $t('Clear') }}</span>
                </button>
                <button
                  type="button"
                  class="action-btn is-primary-solid"
                  :disabled="isDetectingBodies"
                  @click="loadAndDetectBodies(true)"
                >
                  <b-icon
                    pack="mdi"
                    :icon="isDetectingBodies ? 'loading' : 'refresh'"
                    size="is-small"
                    :custom-class="isDetectingBodies ? 'mdi-spin' : ''"
                  />
                  <span>{{ isDetectingBodies ? '検出中...' : '再検出' }}</span>
                </button>
              </div>
            </div>

            <!-- Search タブ -->
            <template v-if="rightTab === 'search'">
              <!-- 検索キーワード & 操作パネル -->
              <div class="search-controls-box">
                <div class="search-controls-top">
                  <div class="site-pills">
                    <label
                      v-for="(label, key) in SiteEnum"
                      :key="key"
                      class="site-pill"
                      :class="{ 'is-active': selectedSite === label }"
                    >
                      <input type="radio" :value="label" v-model="selectedSite" />
                      <span>{{ label }}</span>
                    </label>
                    <label
                      v-if="selectedSite === SiteEnum.FANZA"
                      class="site-pill fanza-solo-pill"
                      :class="{ 'is-active': fanzaSoloOnly }"
                      title="ONにすると複数女優の共演作・ベスト盤を除外し、単独出演作の画像のみ取得します"
                    >
                      <input type="checkbox" v-model="fanzaSoloOnly" />
                      <span>単独出演のみ</span>
                    </label>
                    <label
                      v-if="selectedSite === SiteEnum.FANZA"
                      class="site-pill fanza-solo-pill"
                      :class="{ 'is-active': fanzaExcludeJacket }"
                      title="ONにすると作品ジャケット（パッケージ）画像を除外し、プロフィール・サンプル画像のみ取得します"
                    >
                      <input type="checkbox" v-model="fanzaExcludeJacket" />
                      <span>ジャケット除外</span>
                    </label>
                  </div>
                  <div class="keyword-add-group">
                    <input
                      v-model.trim="newKeyword"
                      class="keyword-input"
                      type="text"
                      placeholder="キーワードを追加"
                      @keyup.enter="addKeyword"
                    />
                    <button type="button" class="action-btn is-neutral" @click="addKeyword">
                      追加
                    </button>
                  </div>
                  <div class="search-exec-group">
                    <button
                      type="button"
                      class="action-btn is-primary-solid"
                      :disabled="isSearching"
                      @click="searchWithSelectedKeywords()"
                    >
                      <b-icon pack="mdi" :icon="isSearching ? 'loading' : 'magnify'" size="is-small" :custom-class="isSearching ? 'mdi-spin' : ''" />
                      <span>{{ $t('Search') }}</span>
                    </button>
                    <button
                      type="button"
                      class="action-btn is-neutral"
                      :disabled="selectedKeywords.length === 0"
                      @click="clearSelection()"
                    >
                      <span>{{ $t('Clear All') }}</span>
                    </button>
                    <button
                      type="button"
                      class="action-btn is-neutral"
                      @click="openSearchInBrowser()"
                      title="現在の検索条件で Bing 画像検索をブラウザで開く"
                    >
                      <b-icon pack="mdi" icon="open-in-new" size="is-small" />
                      <span>ブラウザで開く</span>
                    </button>
                    <button
                      type="button"
                      class="action-btn is-accent"
                      @click="importImagesFromClipboard()"
                      title="クリップボードの画像URL一覧を取り込む"
                    >
                      <b-icon pack="mdi" icon="clipboard-arrow-down-outline" size="is-small" />
                      <span>URL取込</span>
                    </button>
                    <button
                      type="button"
                      class="action-btn is-neutral"
                      :class="{ 'is-active-help': showBookmarkletHelp }"
                      @click="showBookmarkletHelp = !showBookmarkletHelp"
                      title="ブラウザからURL一覧を抽出するブックマークレット・手動貼り付け"
                    >
                      <b-icon pack="mdi" icon="bookmark-outline" size="is-small" />
                      <span>抽出手順</span>
                    </button>
                  </div>
                </div>

                <div v-if="showBookmarkletHelp" class="bookmarklet-help-box">
                  <div class="bookmarklet-help-row">
                    <span class="bookmarklet-help-text">
                      1. 下のリンクをブラウザのブックマークバーへドラッグ（またはコピーして登録）し、Bing検索結果画面でクリック → 本画面の「URL取込」を押してください。
                    </span>
                    <div class="bookmarklet-actions">
                      <a
                        :href="bookmarkletCode"
                        class="action-btn is-primary-solid bookmarklet-drag-link"
                        @click.prevent="copyBookmarkletCode()"
                        title="ブックマークバーへドラッグ＆ドロップ（クリックでコードコピー）"
                      >
                        <b-icon pack="mdi" icon="bookmark-plus-outline" size="is-small" />
                        <span>XBVR画像URL取得</span>
                      </a>
                      <button
                        type="button"
                        class="action-btn is-neutral"
                        @click="copyBookmarkletCode()"
                      >
                        <b-icon pack="mdi" icon="content-copy" size="is-small" />
                        <span>コードコピー</span>
                      </button>
                    </div>
                  </div>
                  <div class="manual-import-row">
                    <textarea
                      v-model="manualImportText"
                      class="manual-import-textarea"
                      rows="2"
                      placeholder="クリップボードから自動読込できない場合は、ここにURL一覧を貼り付けて「貼り付けから取込」を押してください"
                    ></textarea>
                    <button
                      type="button"
                      class="action-btn is-accent"
                      :disabled="!manualImportText.trim()"
                      @click="importImagesFromText(manualImportText)"
                    >
                      <span>貼り付けから取込</span>
                    </button>
                  </div>
                </div>

                <div class="keyword-pills-wrap">
                  <button
                    v-for="category in categories"
                    :key="category"
                    type="button"
                    class="keyword-pill"
                    :class="{ 'is-selected': selectedKeywords.includes(category) }"
                    :aria-pressed="selectedKeywords.includes(category).toString()"
                    @click="toggleKeyword(category)"
                  >
                    {{ $t(category) }}
                  </button>
                </div>
              </div>

              <!-- 検索結果フィルタバー -->
              <div v-if="getImages.length > 0 || isAnalyzingSearch" class="search-filter-toolbar">
                <div class="search-filter-pills">
                  <button
                    v-for="f in searchFilterDefs"
                    :key="f.key"
                    type="button"
                    class="search-filter-btn"
                    :class="`is-${searchFilters[f.key]}`"
                    @click="cycleSearchFilter(f.key)"
                    :title="`${f.label}: クリックで「指定なし → のみ → 除外」を切替`"
                  >
                    <b-icon pack="mdi" :icon="f.icon" size="is-small" />
                    <span>{{ f.label }}</span>
                    <span class="filter-mode-label">
                      {{ searchFilters[f.key] === 'only' ? 'のみ' : (searchFilters[f.key] === 'exclude' ? '除外' : '全て') }}
                    </span>
                    <span class="filter-count-badge">{{ searchFilterCounts[f.key] }}</span>
                  </button>
                  <button
                    v-if="hasActiveSearchFilter"
                    type="button"
                    class="search-filter-reset-btn"
                    @click="resetSearchFilters"
                  >
                    解除
                  </button>
                </div>
                <div class="face-detect-status">
                  <span v-if="isAnalyzingSearch">
                    解析中: {{ searchAnalyzeProgress.done }} / {{ searchAnalyzeProgress.total }} 枚
                  </span>
                  <span v-else-if="searchAnalyzeProgress.total > 0">
                    表示: {{ filteredSearchImages.length }} / {{ getImages.length }} 件
                  </span>
                </div>
              </div>

              <!-- 検索結果グリッド -->
              <div class="search-results-area" ref="searchResultsRef">
                <div v-if="isSearching" class="search-empty-state">
                  <b-icon pack="mdi" icon="loading" size="is-large" custom-class="mdi-spin mb-2" />
                  <span>画像を検索中...</span>
                </div>
                <div v-else-if="getImages.length === 0" class="search-empty-state">
                  <b-icon pack="mdi" icon="image-search-outline" size="is-large" class="mb-2" />
                  <span>キーワードを選択して Search を押してください</span>
                </div>
                <div v-else-if="filteredSearchImages.length === 0" class="search-empty-state">
                  <b-icon pack="mdi" icon="filter-off-outline" size="is-large" class="mb-2" />
                  <span>{{ isAnalyzingSearch ? '条件に一致する画像を解析中です...' : 'フィルタ条件に一致する画像がありません' }}</span>
                </div>
                <ul v-else class="vue-select-image__wrapper">
                  <li
                    v-for="imgItem in filteredSearchImages"
                    :key="imgItem.id"
                    class="vue-select-image__item"
                  >
                    <div
                      class="vue-select-image__thumbnail"
                      :class="{
                        'vue-select-image__thumbnail--selected': isSearchImageSelected(imgItem.id),
                        'vue-select-image__thumbnail--disabled': !!imgItem.disabled
                      }"
                      @click="toggleSearchImageSelection(imgItem)"
                    >
                      <img
                        :src="imgItem.src"
                        :alt="imgItem.alt || ''"
                        class="vue-select-image__img"
                        @error="onSearchImageError($event, imgItem)"
                      />
                    </div>
                  </li>
                </ul>
              </div>
            </template>

            <!-- Face Crop タブ -->
            <template v-else-if="rightTab === 'faceCrop'">
              <div class="face-crop-toolbar">
                <div class="face-filter-pills">
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': faceCropSourceFilter === 'all' }"
                    @click="faceCropSourceFilter = 'all'"
                  >
                    All ({{ faceCropCandidates.length }})
                  </button>
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': faceCropSourceFilter === 'actor' }"
                    @click="faceCropSourceFilter = 'actor'"
                  >
                    Actor ({{ actorFaceCropCount }})
                  </button>
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': faceCropSourceFilter === 'scene' }"
                    @click="faceCropSourceFilter = 'scene'"
                  >
                    Scene ({{ sceneFaceCropCount }})
                  </button>
                </div>
                <div class="face-detect-status">
                  <span v-if="isDetectingFaces">
                    検出中: {{ faceDetectProgress.done }} / {{ faceDetectProgress.total }} 枚（{{ faceCropCandidates.length }} 件）
                  </span>
                  <span v-else-if="faceDetectProgress.total > 0">
                    {{ faceDetectProgress.total }} 枚から {{ faceCropCandidates.length }} 件の顔を検出
                  </span>
                  <span v-else>
                    Actor・出演シーンの画像から顔を検出します
                  </span>
                </div>
              </div>

              <div class="search-results-area">
                <div v-if="isDetectingFaces && filteredFaceCrops.length === 0" class="search-empty-state">
                  <b-icon pack="mdi" icon="loading" size="is-large" custom-class="mdi-spin mb-2" />
                  <span>画像を解析して顔を検出中... ({{ faceDetectProgress.done }} / {{ faceDetectProgress.total }})</span>
                </div>
                <div v-else-if="filteredFaceCrops.length === 0" class="search-empty-state">
                  <b-icon pack="mdi" icon="face-recognition" size="is-large" class="mb-2" />
                  <span>検出された顔画像がありません</span>
                </div>
                <div v-else class="face-crop-grid">
                  <div
                    v-for="crop in filteredFaceCrops"
                    :key="crop.id"
                    class="face-crop-card"
                    :class="{ 'is-selected': selectedFaceCrop && selectedFaceCrop.id === crop.id }"
                    @click="selectedFaceCrop = crop"
                    @dblclick="selectedFaceCrop = crop; setCroppedFaceImage()"
                    :title="crop.sceneTitle ? `${crop.sceneTitle} (${Math.round(crop.score * 100)}%)` : `Actor Image (${Math.round(crop.score * 100)}%)`"
                  >
                    <img :src="crop.dataUrl" alt="Detected Face" class="face-crop-img" />
                    <span class="face-source-badge" :class="crop.sourceType === 'actor' ? 'is-actor' : 'is-scene'">
                      {{ crop.sourceType === 'actor' ? 'Actor' : 'Scene' }}
                    </span>
                    <span class="face-score-badge">{{ Math.round(crop.score * 100) }}%</span>
                  </div>
                </div>
              </div>
            </template>

            <!-- Body Crop タブ -->
            <template v-else>
              <div class="face-crop-toolbar">
                <div class="face-filter-pills">
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': bodyCropTypeFilter === 'all' }"
                    @click="bodyCropTypeFilter = 'all'"
                  >
                    All ({{ bodyCropCandidates.length }})
                  </button>
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': bodyCropTypeFilter === 'waist' }"
                    @click="bodyCropTypeFilter = 'waist'"
                  >
                    腰上 ({{ waistBodyCropCount }})
                  </button>
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': bodyCropTypeFilter === 'knee' }"
                    @click="bodyCropTypeFilter = 'knee'"
                  >
                    膝上 ({{ kneeBodyCropCount }})
                  </button>
                  <span class="toolbar-divider"></span>
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': bodyCropSourceFilter === 'all' }"
                    @click="bodyCropSourceFilter = 'all'"
                  >
                    全ソース
                  </button>
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': bodyCropSourceFilter === 'actor' }"
                    @click="bodyCropSourceFilter = 'actor'"
                  >
                    Actor
                  </button>
                  <button
                    type="button"
                    class="face-filter-btn"
                    :class="{ 'is-active': bodyCropSourceFilter === 'scene' }"
                    @click="bodyCropSourceFilter = 'scene'"
                  >
                    Scene
                  </button>
                </div>
                <div class="face-detect-status">
                  <span v-if="isDetectingBodies">
                    検出中: {{ bodyDetectProgress.done }} / {{ bodyDetectProgress.total }} 枚（{{ bodyCropCandidates.length }} 件）
                  </span>
                  <span v-else-if="bodyDetectProgress.total > 0">
                    {{ bodyDetectProgress.total }} 枚から {{ bodyCropCandidates.length }} 件のBODYを検出
                  </span>
                  <span v-else>
                    Actor・出演シーンの画像から腰上・膝上を抽出します
                  </span>
                </div>
              </div>

              <div class="search-results-area">
                <div v-if="isDetectingBodies && filteredBodyCrops.length === 0" class="search-empty-state">
                  <b-icon pack="mdi" icon="loading" size="is-large" custom-class="mdi-spin mb-2" />
                  <span>画像を解析してBODYを検出中... ({{ bodyDetectProgress.done }} / {{ bodyDetectProgress.total }})</span>
                </div>
                <div v-else-if="filteredBodyCrops.length === 0" class="search-empty-state">
                  <b-icon pack="mdi" icon="human" size="is-large" class="mb-2" />
                  <span>検出されたBODY画像がありません</span>
                </div>
                <div v-else class="face-crop-grid">
                  <div
                    v-for="crop in filteredBodyCrops"
                    :key="crop.id"
                    class="face-crop-card is-body"
                    :class="{ 'is-selected': selectedBodyCropIds.includes(crop.id) }"
                    @click="toggleBodyCropSelection(crop.id)"
                    :title="`${crop.label} (${crop.width}x${crop.height})${crop.sceneTitle ? ' - ' + crop.sceneTitle : ''}`"
                  >
                    <img :src="crop.dataUrl" alt="Detected Body" class="face-crop-img" />
                    <span class="face-source-badge" :class="crop.sourceType === 'actor' ? 'is-actor' : 'is-scene'">
                      {{ crop.sourceType === 'actor' ? 'Actor' : 'Scene' }}
                    </span>
                    <span class="body-type-badge" :class="crop.type === 'waist' ? 'is-waist' : 'is-knee'">
                      {{ crop.label }}
                    </span>
                    <span class="face-score-badge">{{ crop.width }}×{{ crop.height }}</span>
                  </div>
                </div>
              </div>
            </template>
          </div>
        </div>

        <!-- URLリスト編集ビュー -->
        <div v-show="viewMode === 'urls'" class="urls-editor-pane">
          <ListEditor
            :list="actor.imageArray"
            type="image_arr"
            :blurFn="() => blur('image_arr')"
            :showUrl="true"
          />
        </div>
      </section>

      <footer class="modal-card-foot edit-actor-image-foot">
        <div class="foot-hint">
          <span>左ペイン: 矢印キー / ホイールで画像切替</span>
        </div>
        <div class="foot-actions">
          <button type="button" class="action-btn is-neutral is-lg" @click="close">
            Close
          </button>
          <button type="button" class="action-btn is-primary-solid is-lg" @click="save">
            <b-icon pack="mdi" icon="content-save" size="is-small" />
            <span>{{ $t('Save Details') }}</span>
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>

<script>
import ky from 'ky'
import GlobalEvents from 'vue-global-events'
import ListEditor from '../../components/ListEditor'
import VueLoadImage from 'vue-load-image'
import { extractFaceCropsFromImage, extractBodyCropsFromImage } from '../../utils/faceTracker'
import { classifySearchImage } from '../../utils/imageClassifier'

const SiteEnum = Object.freeze({
  BING: 'Bing',
  FANZA: 'FANZA'
})

export default {
  name: 'EditActorImage',
  components: { VueLoadImage, ListEditor, GlobalEvents },
  data () {
    const actor = Object.assign({}, this.$store.state.overlay.actoreditimage.actor)

    let tmpImages
    try {
      tmpImages = JSON.parse(actor.image_arr)
    } catch {
      tmpImages = []
    }
    actor.imageArray = Array.isArray(tmpImages) ? tmpImages.map(i => i) : []
    try {
      actor.aliasArray = JSON.parse(actor.aliases)
    } catch {
      actor.aliasArray = []
    }

    return {
      actor,
      source: JSON.parse(JSON.stringify(actor)),
      changesMade: false,
      extrefsChangesMade: false,
      extrefsArray: [],
      extrefsSource: '',
      getImages: [],
      SelectImage: '',
      SelectMultipleImage: [],
      SiteEnum,
      selectedSite: SiteEnum.BING,
      fanzaSoloOnly: true,
      fanzaExcludeJacket: false,
      categories: ['AV', 'PORN', 'SEXY', 'ERO', 'NAKED', 'CUTE', 'NIPPLE', 'OPPAI', 'BOOBS', 'BUSTY', 'FACE', 'FANZA', 'GRAVURE', 'FULL BODY', 'CLOSE UP', 'BODY SHOT'],
      selectedKeywords: [],
      newKeyword: '',
      carouselSlide: 0,
      isSearching: false,
      viewMode: 'integrated',
      brokenImageUrls: [],
      isCheckingBroken: false,
      isDeletingBroken: false,
      rightTab: 'search',
      faceCropCandidates: [],
      selectedFaceCrop: null,
      faceCropSourceFilter: 'all',
      isDetectingFaces: false,
      isSavingFaceCrop: false,
      faceDetectLoaded: false,
      faceDetectProgress: { done: 0, total: 0 },
      bodyCropCandidates: [],
      selectedBodyCropIds: [],
      bodyCropTypeFilter: 'all',
      bodyCropSourceFilter: 'all',
      isDetectingBodies: false,
      isSavingBodyCrop: false,
      bodyDetectLoaded: false,
      bodyDetectProgress: { done: 0, total: 0 },
      searchFilters: {
        face: 'all',
        nude: 'all',
        swimsuit: 'all',
        text: 'all'
      },
      searchFilterDefs: [
        { key: 'face', label: '顔写真', icon: 'face-recognition' },
        { key: 'nude', label: '裸', icon: 'eye-outline' },
        { key: 'swimsuit', label: '水着', icon: 'swim' },
        { key: 'text', label: '文字', icon: 'format-text' }
      ],
      searchImageTags: {},
      isAnalyzingSearch: false,
      searchAnalyzeProgress: { done: 0, total: 0 },
      showBookmarkletHelp: false,
      manualImportText: ''
    }
  },
  computed: {
    images () {
      if (this.actor.image_arr === undefined || this.actor.image_arr === '') {
        return []
      }
      try {
        return JSON.parse(this.actor.image_arr).filter(im => im !== '')
      } catch {
        return []
      }
    },
    currentSlideUrl () {
      return this.images[this.carouselSlide] || ''
    },
    actorFaceCropCount () {
      return this.faceCropCandidates.filter(c => c.sourceType === 'actor').length
    },
    sceneFaceCropCount () {
      return this.faceCropCandidates.filter(c => c.sourceType === 'scene').length
    },
    filteredFaceCrops () {
      if (this.faceCropSourceFilter === 'all') {
        return this.faceCropCandidates
      }
      return this.faceCropCandidates.filter(c => c.sourceType === this.faceCropSourceFilter)
    },
    waistBodyCropCount () {
      return this.bodyCropCandidates.filter(c => c.type === 'waist').length
    },
    kneeBodyCropCount () {
      return this.bodyCropCandidates.filter(c => c.type === 'knee').length
    },
    filteredBodyCrops () {
      return this.bodyCropCandidates.filter(c => {
        if (this.bodyCropTypeFilter !== 'all' && c.type !== this.bodyCropTypeFilter) return false
        if (this.bodyCropSourceFilter !== 'all' && c.sourceType !== this.bodyCropSourceFilter) return false
        return true
      })
    },
    selectedBodyCrops () {
      const idSet = new Set(this.selectedBodyCropIds)
      return this.bodyCropCandidates.filter(c => idSet.has(c.id))
    },
    hasActiveSearchFilter () {
      return Object.values(this.searchFilters).some(v => v !== 'all')
    },
    searchFilterCounts () {
      const counts = { face: 0, nude: 0, swimsuit: 0, text: 0 }
      this.getImages.forEach(img => {
        const t = this.searchImageTags[img.id]
        if (!t || t.broken) return
        if (t.isFacePhoto) counts.face += 1
        if (t.isNude) counts.nude += 1
        if (t.isSwimsuit) counts.swimsuit += 1
        if (t.hasText) counts.text += 1
      })
      return counts
    },
    filteredSearchImages () {
      if (!this.hasActiveSearchFilter) {
        return this.getImages
      }
      const f = this.searchFilters
      return this.getImages.filter(img => {
        const t = this.searchImageTags[img.id]
        if (!t || t.broken) return false
        if (f.face === 'only' && !t.isFacePhoto) return false
        if (f.face === 'exclude' && t.isFacePhoto) return false
        if (f.nude === 'only' && !t.isNude) return false
        if (f.nude === 'exclude' && t.isNude) return false
        if (f.swimsuit === 'only' && !t.isSwimsuit) return false
        if (f.swimsuit === 'exclude' && t.isSwimsuit) return false
        if (f.text === 'only' && !t.hasText) return false
        if (f.text === 'exclude' && t.hasText) return false
        return true
      })
    },
    selectableFilteredSearchImages () {
      return this.filteredSearchImages.filter(img => !img.disabled)
    },
    bookmarkletCode () {
      return "javascript:(function(){var u=[],s={},a=function(x){if(x&&/^https?:\\/\\//i.test(x)&&!s[x]){s[x]=1;u.push(x);}};document.querySelectorAll('div.imgpt > a.iusc, a.iusc').forEach(function(el){var m=el.getAttribute('m');if(m){try{var o=JSON.parse(m);if(o&&o.murl)a(o.murl);}catch(e){}}var h=el.getAttribute('href')||'';var mt=h.match(/mediaurl=([^&]+)/);if(mt&&mt[1]){try{a(decodeURIComponent(mt[1]));}catch(e){}}});if(!u.length){alert('画像URLが見つかりませんでした');return;}var t=u.join('\\n');var d=function(){alert(u.length+'件の画像URLをコピーしました。XBVRの「URL取込」を押してください。');};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(d).catch(fb);}else{fb();}function fb(){var ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');d();}catch(e){prompt('以下をコピーしてください',t);}document.body.removeChild(ta);}})();"
    }
  },
  watch: {
    images: {
      immediate: true,
      handler (next) {
        if (next.length === 0) {
          this.carouselSlide = 0
        } else if (this.carouselSlide >= next.length) {
          this.carouselSlide = next.length - 1
        }
        const nextSet = new Set(next)
        this.brokenImageUrls = this.brokenImageUrls.filter(u => nextSet.has(u))
        this.detectBrokenImages(next)
      }
    }
  },
  mounted () {
    if (this.actor && this.actor.id) {
      ky.get(`/api/actor/${this.actor.id}`).json().then(data => {
        if (!this._isDestroyed && data && data.id === this.actor.id) {
          this.syncUpdatedActor(data)
        }
      }).catch(() => {})
    }
    // 検索結果の NotFound 画像のみ非表示にする
    const target = this.$refs.searchResultsRef
    if (target) {
      const observer = new MutationObserver(() => {
        const imgs = target.querySelectorAll('img')
        imgs.forEach(img => {
          if (img._errorHandlerAttached) return
          img._errorHandlerAttached = true

          img.addEventListener('error', () => {
            const li = img.closest('li')
            if (li) li.style.display = 'none'
          })
        })
      })

      observer.observe(target, {
        childList: true,
        subtree: true
      })
      this._imgObserver = observer
    }
  },
  beforeDestroy () {
    this._faceDetectRunId = (this._faceDetectRunId || 0) + 1
    this._bodyDetectRunId = (this._bodyDetectRunId || 0) + 1
    this._searchAnalyzeRunId = (this._searchAnalyzeRunId || 0) + 1
    if (this._imgObserver) {
      this._imgObserver.disconnect()
      this._imgObserver = null
    }
  },
  methods: {
    switchRightTab (tab) {
      this.rightTab = tab
      if (tab === 'faceCrop' && !this.faceDetectLoaded && !this.isDetectingFaces) {
        this.loadAndDetectFaces(false)
      } else if (tab === 'bodyCrop' && !this.bodyDetectLoaded && !this.isDetectingBodies) {
        this.loadAndDetectBodies(false)
      }
    },
    loadImageElement (url, size = '700,fit') {
      return new Promise(resolve => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        let settled = false
        const finish = (result) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          img.onload = null
          img.onerror = null
          resolve(result)
        }
        const timer = setTimeout(() => finish(null), 15000)
        img.onload = () => finish(img)
        img.onerror = () => finish(null)
        img.src = this.getImageURL(url, size)
      })
    },
    async collectActorAndSceneImageSources () {
      let actorDetail = this.actor
      try {
        const fetched = await ky.get(`/api/actor/${this.actor.id}`).json()
        if (fetched && fetched.id) {
          actorDetail = fetched
        }
      } catch {
        // fallback to existing actor object
      }

      const seen = new Set()
      const sources = []
      const pushSource = (url, sourceType, sceneTitle = '') => {
        if (!url || typeof url !== 'string') return
        const trimmed = url.trim()
        if (!trimmed || trimmed.startsWith('/myfiles/actor_faces/') || trimmed.startsWith('/myfiles/actor_bodies/')) return
        if (seen.has(trimmed)) return
        seen.add(trimmed)
        sources.push({ url: trimmed, sourceType, sceneTitle })
      }

      this.images.forEach(u => pushSource(u, 'actor'))

      const scenes = Array.isArray(actorDetail.scenes) ? actorDetail.scenes : []
      scenes.forEach(sc => {
        if (!sc) return
        if (sc.cover_url) pushSource(sc.cover_url, 'scene', sc.title || '')
        if (sc.images) {
          try {
            const parsed = typeof sc.images === 'string' ? JSON.parse(sc.images) : sc.images
            if (Array.isArray(parsed)) {
              parsed.forEach(item => {
                if (item && item.url) {
                  pushSource(item.url, 'scene', sc.title || '')
                }
              })
            }
          } catch {
            // ignore malformed JSON
          }
        }
      })

      return sources
    },
    async loadAndDetectFaces (force = false) {
      if (this.isDetectingFaces && !force) return
      const runId = (this._faceDetectRunId || 0) + 1
      this._faceDetectRunId = runId

      this.isDetectingFaces = true
      this.faceCropCandidates = []
      this.selectedFaceCrop = null
      this.faceDetectProgress = { done: 0, total: 0 }

      try {
        const sources = await this.collectActorAndSceneImageSources()
        if (this._isDestroyed || this._faceDetectRunId !== runId) return

        this.faceDetectProgress = { done: 0, total: sources.length }
        if (sources.length === 0) {
          this.faceDetectLoaded = true
          return
        }

        const batchSize = 4
        let candidateIdx = 0
        for (let i = 0; i < sources.length; i += batchSize) {
          if (this._isDestroyed || this._faceDetectRunId !== runId) return
          const batch = sources.slice(i, i + batchSize)
          const loadedImgs = await Promise.all(
            batch.map(async srcItem => ({
              srcItem,
              img: await this.loadImageElement(srcItem.url, '700,fit')
            }))
          )

          for (const { srcItem, img } of loadedImgs) {
            if (this._isDestroyed || this._faceDetectRunId !== runId) return
            this.faceDetectProgress.done += 1
            if (!img) continue
            try {
              const crops = await extractFaceCropsFromImage(img, {
                outputWidth: 234,
                outputHeight: 300,
                widthScale: 2.15,
                topOffsetScale: 0.52,
                minScore: 0.45
              })
              if (this._isDestroyed || this._faceDetectRunId !== runId) return
              crops.forEach(c => {
                candidateIdx += 1
                this.faceCropCandidates.push({
                  id: `${runId}-${candidateIdx}`,
                  dataUrl: c.dataUrl,
                  score: c.score,
                  sourceUrl: srcItem.url,
                  sourceType: srcItem.sourceType,
                  sceneTitle: srcItem.sceneTitle
                })
              })
            } catch {
              // ignore detection error for single image
            }
          }
        }
        this.faceDetectLoaded = true
      } finally {
        if (!this._isDestroyed && this._faceDetectRunId === runId) {
          this.isDetectingFaces = false
        }
      }
    },
    async setCroppedFaceImage () {
      if (!this.selectedFaceCrop || this.isSavingFaceCrop) return
      this.isSavingFaceCrop = true
      try {
        const data = await ky.post('/api_custom/actor/setfacecrop', {
          json: {
            actor_id: this.actor.id,
            image_data: this.selectedFaceCrop.dataUrl
          }
        }).json()
        this.syncUpdatedActor(data)
        this.$buefy.toast.open({
          message: 'Face Image を設定しました',
          type: 'is-success'
        })
      } catch (err) {
        console.error('setCroppedFaceImage failed:', err)
        const status = err && err.response ? err.response.status : null
        const detail = status === 404
          ? 'APIが見つかりません (404)。バックエンドを再ビルド・再起動してください'
          : (status ? `Face Image の設定に失敗しました (${status})` : 'Face Image の設定に失敗しました')
        this.$buefy.toast.open({
          message: detail,
          type: 'is-danger',
          duration: 5000
        })
      } finally {
        this.isSavingFaceCrop = false
      }
    },
    toggleBodyCropSelection (cropId) {
      const idx = this.selectedBodyCropIds.indexOf(cropId)
      if (idx === -1) {
        this.selectedBodyCropIds.push(cropId)
      } else {
        this.selectedBodyCropIds.splice(idx, 1)
      }
    },
    async loadAndDetectBodies (force = false) {
      if (this.isDetectingBodies && !force) return
      const runId = (this._bodyDetectRunId || 0) + 1
      this._bodyDetectRunId = runId

      this.isDetectingBodies = true
      this.bodyCropCandidates = []
      this.selectedBodyCropIds = []
      this.bodyDetectProgress = { done: 0, total: 0 }

      try {
        const sources = await this.collectActorAndSceneImageSources()
        if (this._isDestroyed || this._bodyDetectRunId !== runId) return

        this.bodyDetectProgress = { done: 0, total: sources.length }
        if (sources.length === 0) {
          this.bodyDetectLoaded = true
          return
        }

        const batchSize = 3
        let candidateIdx = 0
        for (let i = 0; i < sources.length; i += batchSize) {
          if (this._isDestroyed || this._bodyDetectRunId !== runId) return
          const batch = sources.slice(i, i + batchSize)
          const loadedImgs = await Promise.all(
            batch.map(async srcItem => ({
              srcItem,
              img: await this.loadImageElement(srcItem.url, '0x')
            }))
          )

          for (const { srcItem, img } of loadedImgs) {
            if (this._isDestroyed || this._bodyDetectRunId !== runId) return
            this.bodyDetectProgress.done += 1
            if (!img) continue
            try {
              const crops = await extractBodyCropsFromImage(img, {
                aspectRatio: 0.75,
                minWidth: 720,
                minHeight: 960
              })
              if (this._isDestroyed || this._bodyDetectRunId !== runId) return
              crops.forEach(c => {
                candidateIdx += 1
                this.bodyCropCandidates.push({
                  id: `body-${runId}-${candidateIdx}`,
                  type: c.type,
                  label: c.label,
                  dataUrl: c.dataUrl,
                  width: c.width,
                  height: c.height,
                  score: c.score,
                  sourceUrl: srcItem.url,
                  sourceType: srcItem.sourceType,
                  sceneTitle: srcItem.sceneTitle
                })
              })
            } catch {
              // ignore detection error for single image
            }
          }
        }
        this.bodyDetectLoaded = true
      } finally {
        if (!this._isDestroyed && this._bodyDetectRunId === runId) {
          this.isDetectingBodies = false
        }
      }
    },
    async setCroppedMainImage () {
      if (this.selectedBodyCrops.length !== 1 || this.isSavingBodyCrop) return
      const target = this.selectedBodyCrops[0]
      this.isSavingBodyCrop = true
      try {
        const data = await ky.post('/api_custom/actor/setmaincrop', {
          json: {
            actor_id: this.actor.id,
            image_data: target.dataUrl
          }
        }).json()
        this.syncUpdatedActor(data)
        this.carouselSlide = 0
        this.selectedBodyCropIds = []
        this.$buefy.toast.open({
          message: 'Main Image を設定しました',
          type: 'is-success'
        })
      } catch (err) {
        console.error('setCroppedMainImage failed:', err)
        const status = err && err.response ? err.response.status : null
        const detail = status === 404
          ? 'APIが見つかりません (404)。バックエンドを再ビルド・再起動してください'
          : (status ? `Main Image の設定に失敗しました (${status})` : 'Main Image の設定に失敗しました')
        this.$buefy.toast.open({
          message: detail,
          type: 'is-danger',
          duration: 5000
        })
      } finally {
        this.isSavingBodyCrop = false
      }
    },
    async addCroppedBodyImages () {
      if (this.selectedBodyCrops.length === 0 || this.isSavingBodyCrop) return
      const prevLen = this.images.length
      const count = this.selectedBodyCrops.length
      this.isSavingBodyCrop = true
      try {
        const data = await ky.post('/api_custom/actor/addbodycrops', {
          json: {
            actor_id: this.actor.id,
            image_datas: this.selectedBodyCrops.map(c => c.dataUrl)
          }
        }).json()
        this.syncUpdatedActor(data)
        if (this.images.length > prevLen) {
          this.carouselSlide = prevLen
          this.scrollThumbIntoView()
        }
        this.selectedBodyCropIds = []
        this.$buefy.toast.open({
          message: `${count}件のBODY画像を追加しました`,
          type: 'is-success'
        })
      } catch (err) {
        console.error('addCroppedBodyImages failed:', err)
        const status = err && err.response ? err.response.status : null
        const detail = status === 404
          ? 'APIが見つかりません (404)。バックエンドを再ビルド・再起動してください'
          : (status ? `BODY画像の追加に失敗しました (${status})` : 'BODY画像の追加に失敗しました')
        this.$buefy.toast.open({
          message: detail,
          type: 'is-danger',
          duration: 5000
        })
      } finally {
        this.isSavingBodyCrop = false
      }
    },
    selectSlide (idx) {
      this.carouselSlide = idx
      this.scrollThumbIntoView()
    },
    prevSlide () {
      if (this.carouselSlide > 0) {
        this.carouselSlide -= 1
        this.scrollThumbIntoView()
      }
    },
    nextSlide () {
      if (this.carouselSlide < this.images.length - 1) {
        this.carouselSlide += 1
        this.scrollThumbIntoView()
      }
    },
    onStageWheel (e) {
      if (this.images.length <= 1) return
      if (e.deltaY > 0 || e.deltaX > 0) {
        this.nextSlide()
      } else if (e.deltaY < 0 || e.deltaX < 0) {
        this.prevSlide()
      }
    },
    scrollThumbIntoView () {
      this.$nextTick(() => {
        const container = this.$refs.actorThumbsRef
        if (!container) return
        const active = container.querySelector('.actor-thumb-item.is-active')
        if (active && active.scrollIntoView) {
          active.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
        }
      })
    },
    addKeyword () {
      if (this.newKeyword && !this.categories.includes(this.newKeyword)) {
        this.categories.push(this.newKeyword)
        this.selectedKeywords.push(this.newKeyword)
      }
      this.newKeyword = ''
    },
    toggleKeyword (category) {
      const index = this.selectedKeywords.indexOf(category)
      if (index === -1) {
        this.selectedKeywords.push(category)
      } else {
        this.selectedKeywords.splice(index, 1)
      }
    },
    buildKeywordString () {
      return this.selectedKeywords
        .map(kw => (kw.includes(' ') ? `"${kw}"` : kw))
        .join(' ')
    },
    searchWithSelectedKeywords () {
      this.scrapeActorImage(this.selectedSite, this.buildKeywordString())
    },
    openSearchInBrowser () {
      const actorName = (this.actor && this.actor.name) ? this.actor.name.trim() : ''
      const kw = this.buildKeywordString().trim()
      const query = [actorName, kw].filter(Boolean).join(' ')
      const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}`
      window.open(url, '_blank', 'noopener,noreferrer')
    },
    parseImageUrlsFromText (rawText) {
      if (!rawText || typeof rawText !== 'string') return []
      const trimmed = rawText.trim()
      if (!trimmed) return []
      let candidates = []
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed)
          if (Array.isArray(parsed)) {
            candidates = parsed.map(v => (typeof v === 'string' ? v : (v && v.src) || ''))
          }
        } catch {
          candidates = trimmed.split(/[\r\n\s]+/)
        }
      } else {
        candidates = trimmed.split(/[\r\n\s]+/)
      }
      const seen = new Set()
      const urls = []
      candidates.forEach(item => {
        const u = (item || '').trim()
        if (/^https?:\/\//i.test(u) && !seen.has(u)) {
          seen.add(u)
          urls.push(u)
        }
      })
      return urls
    },
    importImagesFromText (rawText) {
      const urls = this.parseImageUrlsFromText(rawText)
      if (urls.length === 0) {
        this.$buefy.toast.open({
          message: '有効な画像URLが見つかりませんでした',
          type: 'is-warning'
        })
        return
      }
      this.resetSelection()
      this._searchAnalyzeRunId = (this._searchAnalyzeRunId || 0) + 1
      this.searchImageTags = {}
      this.searchAnalyzeProgress = { done: 0, total: 0 }
      this.isAnalyzingSearch = false
      const imgs = urls.map((src, idx) => ({
        id: `clip-${Date.now()}-${idx + 1}`,
        src,
        alt: ''
      }))
      this.getImages = imgs
      this.manualImportText = ''
      this.$buefy.toast.open({
        message: `${imgs.length} 件の画像URLを取り込みました`,
        type: 'is-success'
      })
      this.analyzeSearchResults(imgs)
    },
    async importImagesFromClipboard () {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        this.showBookmarkletHelp = true
        this.$buefy.toast.open({
          message: 'クリップボードの自動読込に対応していないため、下の入力欄に貼り付けてください',
          type: 'is-warning'
        })
        return
      }
      try {
        const text = await navigator.clipboard.readText()
        if (!text || !text.trim()) {
          this.$buefy.toast.open({
            message: 'クリップボードが空です',
            type: 'is-warning'
          })
          return
        }
        this.importImagesFromText(text)
      } catch {
        this.showBookmarkletHelp = true
        this.$buefy.toast.open({
          message: 'クリップボードの読込が許可されませんでした。下の入力欄に貼り付けて取り込んでください',
          type: 'is-warning'
        })
      }
    },
    async copyBookmarkletCode () {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(this.bookmarkletCode)
          this.$buefy.toast.open({
            message: 'ブックマークレットをコピーしました（ブックマークのURL欄に貼り付けて登録してください）',
            type: 'is-success',
            duration: 4000
          })
          return
        }
      } catch {
        // fallback below
      }
      window.prompt('以下のコードをブックマークのURL欄に貼り付けてください', this.bookmarkletCode)
    },
    clearSelection () {
      this.selectedKeywords = []
    },
    syncUpdatedActor (data) {
      if (!data) return
      let parsedImages = []
      try {
        parsedImages = JSON.parse(data.image_arr)
      } catch {
        parsedImages = []
      }
      data.imageArray = Array.isArray(parsedImages) ? parsedImages.map(i => i) : []

      this.actor = data
      this.$store.state.overlay.actoreditimage.actor = data
      this.$store.state.overlay.actordetails.actor = data
      if (this.$store.state.overlay.actorcollection.actor && this.$store.state.overlay.actorcollection.actor.id === data.id) {
        this.$store.state.overlay.actorcollection.actor = data
      }
      this.$store.commit('actorList/updateActor', data)
      window.dispatchEvent(new CustomEvent('xbvr-actor-updated', { detail: data }))
    },
    changeActorImage () {
      if (!this.currentSlideUrl) return
      ky.post('/api/actor/setimage', {
        json: {
          actor_id: this.actor.id,
          url: this.currentSlideUrl
        }
      }).json().then(data => {
        this.syncUpdatedActor(data)
        this.carouselSlide = 0
      })
    },
    changeActorFaceImage () {
      if (!this.currentSlideUrl) return
      ky.post('/api_custom/actor/setfaceimage', {
        json: {
          actor_id: this.actor.id,
          url: this.currentSlideUrl
        }
      }).json().then(data => {
        this.syncUpdatedActor(data)
      })
    },
    deleteActorImage () {
      if (!this.currentSlideUrl) return
      ky.delete('/api/actor/delimage', {
        json: {
          actor_id: this.actor.id,
          url: this.currentSlideUrl
        }
      }).json().then(data => {
        this.syncUpdatedActor(data)
      })
    },
    isBrokenImage (url) {
      return this.brokenImageUrls.includes(url)
    },
    probeImageUrl (url) {
      return new Promise(resolve => {
        const img = new Image()
        let settled = false
        const finish = (isOk) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          img.onload = null
          img.onerror = null
          resolve(isOk)
        }
        const timer = setTimeout(() => finish(false), 10000)
        img.onload = () => finish(true)
        img.onerror = () => finish(false)
        img.src = this.getImageURL(url, 'x85')
      })
    },
    async detectBrokenImages (targetList = this.images) {
      if (!Array.isArray(targetList) || targetList.length === 0) {
        this.brokenImageUrls = []
        return []
      }
      const seq = (this._brokenCheckSeq || 0) + 1
      this._brokenCheckSeq = seq
      this.isCheckingBroken = true
      const promise = (async () => {
        const uniqueUrls = Array.from(new Set(targetList))
        const results = await Promise.all(
          uniqueUrls.map(async url => ({ url, ok: await this.probeImageUrl(url) }))
        )
        const broken = results.filter(r => !r.ok).map(r => r.url)
        if (!this._isDestroyed && this._brokenCheckSeq === seq) {
          this.brokenImageUrls = broken
        }
        return broken
      })().finally(() => {
        if (!this._isDestroyed && this._brokenCheckSeq === seq) {
          this.isCheckingBroken = false
        }
      })
      this._brokenCheckPromise = promise
      return promise
    },
    async deleteBrokenImages () {
      if (this.brokenImageUrls.length === 0 || this.isDeletingBroken || this.isCheckingBroken) return
      const broken = this.isCheckingBroken && this._brokenCheckPromise
        ? await this._brokenCheckPromise
        : await this.detectBrokenImages(this.images)

      if (!broken || broken.length === 0) {
        this.$buefy.toast.open({
          message: 'リンク切れの画像は見つかりませんでした',
          type: 'is-info'
        })
        return
      }

      this.$buefy.dialog.confirm({
        title: 'リンク切れ画像の一括削除',
        message: `リンクが切れている画像 ${broken.length} 件を削除しますか？`,
        confirmText: '削除する',
        cancelText: 'キャンセル',
        type: 'is-danger',
        hasIcon: true,
        onConfirm: async () => {
          this.isDeletingBroken = true
          try {
            let latestActor = null
            for (const url of broken) {
              latestActor = await ky.delete('/api/actor/delimage', {
                json: {
                  actor_id: this.actor.id,
                  url
                }
              }).json()
            }
            if (latestActor) {
              this.syncUpdatedActor(latestActor)
            }
            this.brokenImageUrls = []
            this.$buefy.toast.open({
              message: `${broken.length}件のリンク切れ画像を削除しました`,
              type: 'is-success'
            })
          } catch (e) {
            this.$buefy.toast.open({
              message: 'リンク切れ画像の削除中にエラーが発生しました',
              type: 'is-danger'
            })
          } finally {
            this.isDeletingBroken = false
          }
        }
      })
    },
    setActorImage () {
      const selected = this.SelectMultipleImage[0]
      if (!selected) return
      const selectedId = selected.id

      ky.post('/api/actor/setimage', {
        json: {
          actor_id: this.actor.id,
          url: selected.url
        }
      }).json().then(data => {
        this.syncUpdatedActor(data)
        this.carouselSlide = 0
        if (selectedId != null) {
          const target = this.getImages.find(img => img.id === selectedId)
          if (target) this.$set(target, 'disabled', true)
        }
        this.resetSelection()
      })
    },
    setActorFaceImage () {
      const selected = this.SelectMultipleImage[0]
      if (!selected) return
      const selectedId = selected.id

      ky.post('/api_custom/actor/setfaceimage', {
        json: {
          actor_id: this.actor.id,
          url: selected.url
        }
      }).json().then(data => {
        this.syncUpdatedActor(data)
        if (selectedId != null) {
          const target = this.getImages.find(img => img.id === selectedId)
          if (target) this.$set(target, 'disabled', true)
        }
        this.resetSelection()
      })
    },
    addActorImages () {
      if (this.SelectMultipleImage.length === 0) return
      const prevLen = this.images.length
      ky.post('/api_custom/actor/addimages', {
        json: {
          actor_id: this.actor.id,
          urls: this.SelectMultipleImage.map(img => img.url)
        }
      }).json().then(data => {
        this.syncUpdatedActor(data)
        if (this.images.length > prevLen) {
          this.carouselSlide = prevLen
          this.scrollThumbIntoView()
        }
        this.SelectMultipleImage.forEach(selected => {
          const target = this.getImages.find(img => img.id === selected.id)
          if (target) this.$set(target, 'disabled', true)
        })
        this.resetSelection()
      })
    },
    resetSelection () {
      this.SelectMultipleImage = []
    },
    isSearchImageSelected (id) {
      return this.SelectMultipleImage.some(item => item.id === id)
    },
    toggleSearchImageSelection (imgItem) {
      if (!imgItem || imgItem.disabled) return
      const idx = this.SelectMultipleImage.findIndex(item => item.id === imgItem.id)
      if (idx === -1) {
        this.SelectMultipleImage.push({ id: imgItem.id, url: imgItem.src })
      } else {
        this.SelectMultipleImage.splice(idx, 1)
      }
    },
    selectAllFilteredSearchImages () {
      this.SelectMultipleImage = this.selectableFilteredSearchImages.map(img => ({
        id: img.id,
        url: img.src
      }))
    },
    onSearchImageError (e, imgItem) {
      if (e && e.target) {
        const li = e.target.closest('li')
        if (li) li.style.display = 'none'
      }
      if (imgItem && imgItem.id != null && !this.searchImageTags[imgItem.id]) {
        this.$set(this.searchImageTags, imgItem.id, { broken: true })
      }
    },
    getImageURL (u, size) {
      if (!u) return '/ui/images/blank_female_profile.png'
      if (u.startsWith('http') || u.startsWith('https')) {
        return '/img/' + size + '/' + u.replace('://', ':/')
      }
      return u
    },
    getIndicatorURL (idx) {
      if (this.images[idx] !== undefined) {
        return this.getImageURL(this.images[idx], 'x85')
      }
      return '/ui/images/blank_female_profile.png'
    },
    cycleSearchFilter (key) {
      const order = ['all', 'only', 'exclude']
      const cur = this.searchFilters[key] || 'all'
      const next = order[(order.indexOf(cur) + 1) % order.length]
      this.$set(this.searchFilters, key, next)
      this.resetSelection()
    },
    resetSearchFilters () {
      this.searchFilters = { face: 'all', nude: 'all', swimsuit: 'all', text: 'all' }
      this.resetSelection()
    },
    async analyzeSearchResults (images) {
      const runId = (this._searchAnalyzeRunId || 0) + 1
      this._searchAnalyzeRunId = runId
      this.searchImageTags = {}
      this.searchAnalyzeProgress = { done: 0, total: Array.isArray(images) ? images.length : 0 }
      if (!Array.isArray(images) || images.length === 0) {
        this.isAnalyzingSearch = false
        return
      }

      this.isAnalyzingSearch = true
      try {
        const batchSize = 3
        for (let i = 0; i < images.length; i += batchSize) {
          if (this._isDestroyed || this._searchAnalyzeRunId !== runId) return
          const batch = images.slice(i, i + batchSize)
          const loadedImgs = await Promise.all(
            batch.map(async item => ({
              item,
              img: await this.loadImageElement(item.src, '700,fit')
            }))
          )
          for (const { item, img } of loadedImgs) {
            if (this._isDestroyed || this._searchAnalyzeRunId !== runId) return
            if (!img) {
              this.$set(this.searchImageTags, item.id, { broken: true })
            } else {
              const tags = await classifySearchImage(img)
              if (this._isDestroyed || this._searchAnalyzeRunId !== runId) return
              this.$set(this.searchImageTags, item.id, tags)
            }
            this.searchAnalyzeProgress.done += 1
          }
        }
      } finally {
        if (!this._isDestroyed && this._searchAnalyzeRunId === runId) {
          this.isAnalyzingSearch = false
        }
      }
    },
    scrapeActorImage (site, val) {
      this.resetSelection()
      this._searchAnalyzeRunId = (this._searchAnalyzeRunId || 0) + 1
      this.getImages = []
      this.searchImageTags = {}
      this.searchAnalyzeProgress = { done: 0, total: 0 }
      this.isAnalyzingSearch = false
      this.isSearching = true
      ky.post('/api_custom/images/searchImage', {
        json: {
          actor_id: this.actor.id,
          url: '',
          keyword: val,
          site: site,
          solo_only: site === SiteEnum.FANZA ? this.fanzaSoloOnly : undefined,
          exclude_jacket: site === SiteEnum.FANZA ? this.fanzaExcludeJacket : undefined
        },
        timeout: 30000
      }).json().then(data => {
        const imgs = (data && Array.isArray(data.images)) ? data.images : []
        this.getImages = imgs
        if (imgs.length > 0) {
          this.analyzeSearchResults(imgs)
        } else {
          this.$buefy.toast.open({
            message: `${site} から画像が見つかりませんでした`,
            type: 'is-warning',
            duration: 3000
          })
        }
      }).catch(async err => {
        this.getImages = []
        let msg = `${site} からの画像取得に失敗しました`
        if (err && err.response) {
          try {
            const text = await err.response.text()
            if (text && text.trim()) msg = text.trim()
          } catch (e) {
            // ignore
          }
        }
        this.$buefy.toast.open({
          message: msg,
          type: 'is-danger',
          duration: 4500
        })
      }).finally(() => {
        this.isSearching = false
      })
    },
    close () {
      if (this.changesMade || this.extrefsChangesMade) {
        this.$buefy.dialog.confirm({
          title: 'Close without saving',
          message: 'Are you sure you want to close before saving your changes?',
          confirmText: 'Close',
          type: 'is-warning',
          hasIcon: true,
          onConfirm: () => this.$store.commit('overlay/hideActorEditImage')
        })
        return
      }
      this.$store.commit('overlay/hideActorEditImage')
    },
    async save () {
      this.$store.state.actorList.isLoading = true
      if (Array.isArray(this.actor.imageArray)) {
        this.actor.image_arr = JSON.stringify(this.actor.imageArray)
      }

      await ky.post(`/api/actor/edit/${this.actor.id}`, { json: { ...this.actor } })
      await ky.get('/api/actor/' + this.actor.id).json().then(data => {
        if (data.id !== 0) {
          this.syncUpdatedActor(data)
        }
      })

      if (!this.$route || this.$route.name !== 'actorsCollection') {
        this.$store.dispatch('actorList/load', { offset: this.$store.state.actorList.offset - this.$store.state.actorList.limit })
      }
      this.changesMade = false
      this.extrefsChangesMade = false
      this.$store.state.actorList.isLoading = false
      this.close()
    },
    blur (field) {
      if (this.changesMade) return
      if (['image_arr', 'tattoos', 'piercings', 'aliases', 'urls'].includes(field)) {
        if (this.actor[field].length !== this.source[field].length) {
          this.changesMade = true
        } else {
          for (let i = 0; i < this.actor[field].length; i++) {
            if (this.actor[field][i] !== this.source[field][i]) {
              this.changesMade = true
              break
            }
          }
        }
      } else if (this.actor[field] !== this.source[field]) {
        this.changesMade = true
      }
    }
  }
}
</script>

<style scoped>
.edit-actor-image-modal {
  width: 94%;
  max-width: 1680px;
  height: 92%;
  background: #14161c;
  border: 1px solid #2d313d;
  border-radius: 10px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.modal-card-head {
  background: #1b1e25;
  border-bottom: 1px solid #2d313d;
  padding: 0.65rem 1rem;
  justify-content: space-between;
}

.modal-head-left {
  display: flex;
  align-items: center;
  gap: 1rem;
  min-width: 0;
}

.modal-card-title {
  color: #f3f4f6;
  font-size: 1.05rem;
  font-weight: 700;
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.view-mode-pills {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  background: #14161c;
  border: 1px solid #353945;
  border-radius: 8px;
}

.view-mode-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 4px 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #9ca3af;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.view-mode-btn:hover {
  color: #ffffff;
  background: #272b36;
}

.view-mode-btn.is-active {
  background: #7957d5;
  color: #ffffff;
}

.modal-card-body {
  flex: 1;
  min-height: 0;
  padding: 0.75rem;
  background: #14161c;
  color: #e6e8ef;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.integrated-layout {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 0.75rem;
  overflow: hidden;
}

.left-actor-pane {
  flex: 0 0 43%;
  min-width: 340px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  background: #181a20;
  border: 1px solid #353945;
  border-radius: 8px;
  padding: 0.65rem;
}

.right-search-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  background: #181a20;
  border: 1px solid #353945;
  border-radius: 8px;
  padding: 0.65rem;
}

.urls-editor-pane {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: #181a20;
  border: 1px solid #353945;
  border-radius: 8px;
  padding: 0.75rem;
}

.pane-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
  flex-shrink: 0;
}

.pane-title-group {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}

.pane-badge {
  font-size: 0.65rem;
  font-weight: 800;
  letter-spacing: 0.05em;
  padding: 2px 7px;
  border-radius: 4px;
  color: #ffffff;
}

.pane-badge.is-actor {
  background: #00a8e1;
}

.pane-badge.is-search {
  background: #7957d5;
}

.pane-title {
  font-size: 0.92rem;
  font-weight: 700;
  color: #f3f4f6;
}

.pane-counter {
  font-size: 0.75rem;
  color: #9ca3af;
  background: #232732;
  border: 1px solid #353945;
  border-radius: 999px;
  padding: 1px 8px;
}

.actor-action-btns,
.search-action-btns {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.action-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 5px 10px;
  border-radius: 6px;
  border: 1px solid #4b5563;
  background: #232732;
  color: #e5e7eb;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.action-btn:hover:not(:disabled) {
  background: #2f3544;
  border-color: #6b7280;
  color: #ffffff;
}

.action-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.action-btn.is-lg {
  padding: 7px 16px;
  font-size: 0.85rem;
}

.action-btn.is-accent {
  background: rgba(121, 87, 213, 0.22);
  border-color: #7957d5;
  color: #e9d5ff;
}

.action-btn.is-accent:hover:not(:disabled) {
  background: #7957d5;
  border-color: #8b6ce0;
  color: #ffffff;
}

.action-btn.is-primary-solid {
  background: #7957d5;
  border-color: #8b6ce0;
  color: #ffffff;
}

.action-btn.is-primary-solid:hover:not(:disabled) {
  background: #8b6ce0;
  border-color: #a78bfa;
}

.action-btn.is-success {
  background: rgba(16, 185, 129, 0.2);
  border-color: #10b981;
  color: #a7f3d0;
}

.action-btn.is-success:hover:not(:disabled) {
  background: #10b981;
  border-color: #34d399;
  color: #ffffff;
}

.action-btn.is-danger {
  background: rgba(239, 68, 68, 0.16);
  border-color: #ef4444;
  color: #fecaca;
}

.action-btn.is-danger:hover:not(:disabled) {
  background: #ef4444;
  border-color: #f87171;
  color: #ffffff;
}

.action-btn.is-warning {
  background: rgba(245, 158, 11, 0.16);
  border-color: #f59e0b;
  color: #fde68a;
}

.action-btn.is-warning:hover:not(:disabled) {
  background: #d97706;
  border-color: #f59e0b;
  color: #ffffff;
}

/* 左ペイン: ステージ・サムネイル・Main/Faceプレビュー */
.actor-stage {
  position: relative;
  flex: 1;
  min-height: 180px;
  background: #111318;
  border: 1px solid #2d313d;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.actor-stage.is-empty {
  flex-direction: column;
  color: #9ca3af;
  font-size: 0.85rem;
  padding: 1rem;
  text-align: center;
}

.stage-main-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  user-select: none;
}

.stage-nav-btn {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 34px;
  height: 52px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(17, 19, 24, 0.72);
  color: #f3f4f6;
  font-size: 1.15rem;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s ease;
}

.stage-nav-btn:hover:not(:disabled) {
  background: rgba(121, 87, 213, 0.85);
}

.stage-nav-btn:disabled {
  opacity: 0.25;
  cursor: default;
}

.stage-nav-btn.is-left {
  left: 8px;
}

.stage-nav-btn.is-right {
  right: 8px;
}

.actor-thumbs {
  flex-shrink: 0;
  display: flex;
  gap: 0.4rem;
  overflow-x: auto;
  padding: 0.25rem 0.1rem;
}

.actor-thumb-item {
  position: relative;
  flex: 0 0 auto;
  width: 62px;
  height: 76px;
  border-radius: 6px;
  overflow: hidden;
  border: 2px solid transparent;
  background: #111318;
  cursor: pointer;
  opacity: 0.65;
  transition: all 0.15s ease;
  display: flex;
  align-items: center;
  justify-content: center;
}

.actor-thumb-item.is-broken {
  border-color: #ef4444;
  opacity: 0.85;
}

.thumb-broken-badge {
  position: absolute;
  top: 2px;
  right: 2px;
  z-index: 2;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #ef4444;
  color: #ffffff;
  font-size: 0.68rem;
  font-weight: 800;
  line-height: 16px;
  text-align: center;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
}

.actor-thumb-item:hover {
  opacity: 0.95;
}

.actor-thumb-item.is-active {
  opacity: 1;
  border-color: #7957d5;
  box-shadow: 0 0 0 2px rgba(121, 87, 213, 0.35);
}

.actor-thumb-item img {
  max-width: 100%;
  max-height: 100%;
  object-fit: cover;
}

.left-pane-body {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 0.6rem;
  overflow: hidden;
}

.actor-gallery-area {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.current-images-preview {
  flex: 0 0 148px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.preview-card {
  flex: 1;
  min-height: 0;
  background: #1b1e25;
  border: 1px solid #2d313d;
  border-radius: 6px;
  padding: 0.35rem 0.45rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
}

.preview-label {
  flex-shrink: 0;
  font-size: 0.72rem;
  font-weight: 600;
  color: #9ca3af;
}

.preview-img-box {
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #111318;
  border-radius: 4px;
  overflow: hidden;
}

.preview-img-box img {
  max-height: 100%;
  max-width: 100%;
  object-fit: contain;
}

.preview-empty {
  font-size: 0.72rem;
  color: #6b7280;
}

/* 右ペイン: 検索コントロール & 結果グリッド */
.search-controls-box {
  flex-shrink: 0;
  background: #1b1e25;
  border: 1px solid #2d313d;
  border-radius: 8px;
  padding: 0.55rem 0.65rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.search-controls-top {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.site-pills {
  display: inline-flex;
  align-items: center;
  background: #14161c;
  border: 1px solid #353945;
  border-radius: 6px;
  padding: 2px;
}

.site-pill {
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 0.76rem;
  font-weight: 700;
  color: #9ca3af;
  cursor: pointer;
  user-select: none;
}

.site-pill input {
  display: none;
}

.site-pill.is-active {
  background: #7957d5;
  color: #ffffff;
}

.keyword-add-group {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  flex: 1;
  min-width: 180px;
}

.keyword-input {
  flex: 1;
  min-width: 120px;
  background: #14161c;
  border: 1px solid #353945;
  border-radius: 6px;
  color: #f3f4f6;
  padding: 4px 10px;
  font-size: 0.8rem;
  outline: none;
}

.keyword-input:focus {
  border-color: #7957d5;
}

.search-exec-group {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.keyword-pills-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.keyword-pill {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid #353945;
  background: #232732;
  color: #d1d5db;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
}

.keyword-pill:hover {
  background: #2f3544;
  border-color: #4b5563;
  color: #ffffff;
}

.keyword-pill.is-selected {
  background: #7957d5;
  border-color: #8b6ce0;
  color: #ffffff;
  box-shadow: 0 2px 6px rgba(121, 87, 213, 0.35);
}

.search-results-area {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: #111318;
  border: 1px solid #2d313d;
  border-radius: 8px;
  padding: 0.6rem;
}

.search-empty-state {
  height: 100%;
  min-height: 220px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #9ca3af;
  font-size: 0.85rem;
}

.right-tab-pills {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  background: #14161c;
  border: 1px solid #353945;
  border-radius: 8px;
}

.right-tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 5px 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #9ca3af;
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s ease;
}

.right-tab-btn:hover {
  color: #ffffff;
  background: #272b36;
}

.right-tab-btn.is-active {
  background: #7957d5;
  color: #ffffff;
}

.tab-count-badge {
  font-size: 0.7rem;
  background: rgba(0, 0, 0, 0.25);
  border-radius: 999px;
  padding: 0 6px;
}

.face-crop-toolbar {
  flex-shrink: 0;
  background: #1b1e25;
  border: 1px solid #2d313d;
  border-radius: 8px;
  padding: 0.45rem 0.65rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.face-filter-pills {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.face-filter-btn {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid #353945;
  background: #232732;
  color: #d1d5db;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
}

.face-filter-btn:hover {
  background: #2f3544;
  color: #ffffff;
}

.face-filter-btn.is-active {
  background: #7957d5;
  border-color: #8b6ce0;
  color: #ffffff;
}

.face-detect-status {
  font-size: 0.75rem;
  color: #9ca3af;
}

.face-crop-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: 10px;
}

.face-crop-card {
  position: relative;
  aspect-ratio: 234 / 300;
  background: #1b1e25;
  border: 2px solid #2d313d;
  border-radius: 8px;
  overflow: hidden;
  cursor: pointer;
  transition: all 0.15s ease;
}

.face-crop-card.is-body {
  aspect-ratio: 3 / 4;
}

.toolbar-divider {
  width: 1px;
  height: 18px;
  background: #353945;
  margin: 0 4px;
}

.body-type-badge {
  position: absolute;
  top: 5px;
  right: 5px;
  font-size: 0.65rem;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  color: #ffffff;
}

.body-type-badge.is-waist {
  background: rgba(16, 185, 129, 0.88);
}

.body-type-badge.is-knee {
  background: rgba(217, 119, 6, 0.88);
}

.search-filter-toolbar {
  flex-shrink: 0;
  background: #1b1e25;
  border: 1px solid #2d313d;
  border-radius: 8px;
  padding: 0.4rem 0.65rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.search-filter-pills {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.search-filter-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid #353945;
  background: #232732;
  color: #d1d5db;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
}

.search-filter-btn:hover {
  background: #2f3544;
  color: #ffffff;
}

.search-filter-btn.is-only {
  background: rgba(121, 87, 213, 0.25);
  border-color: #7957d5;
  color: #f3e8ff;
}

.search-filter-btn.is-exclude {
  background: rgba(239, 68, 68, 0.2);
  border-color: #ef4444;
  color: #fecaca;
}

.filter-mode-label {
  font-size: 0.68rem;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.28);
}

.filter-count-badge {
  font-size: 0.68rem;
  color: #9ca3af;
}

.search-filter-reset-btn {
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid #4b5563;
  background: transparent;
  color: #9ca3af;
  font-size: 0.72rem;
  cursor: pointer;
}

.search-filter-reset-btn:hover {
  color: #ffffff;
  border-color: #6b7280;
}

.face-crop-card:hover {
  border-color: #6b7280;
  transform: translateY(-1px);
}

.face-crop-card.is-selected {
  border-color: #7957d5;
  box-shadow: 0 0 0 2px rgba(121, 87, 213, 0.45);
}

.face-crop-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.face-source-badge {
  position: absolute;
  top: 5px;
  left: 5px;
  font-size: 0.65rem;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  color: #ffffff;
}

.face-source-badge.is-actor {
  background: rgba(0, 168, 225, 0.85);
}

.face-source-badge.is-scene {
  background: rgba(121, 87, 213, 0.85);
}

.face-score-badge {
  position: absolute;
  bottom: 5px;
  right: 5px;
  font-size: 0.66rem;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(17, 19, 24, 0.78);
  color: #e5e7eb;
}

/* フッター */
.edit-actor-image-foot {
  background: #1b1e25;
  border-top: 1px solid #2d313d;
  padding: 0.6rem 1rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.foot-hint {
  font-size: 0.75rem;
  color: #9ca3af;
}

.foot-actions {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}
</style>

<style>
.right-search-pane .vue-select-image__wrapper {
  overflow: visible;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
  gap: 10px;
  padding: 0;
  margin: 0;
}

.right-search-pane .vue-select-image__item {
  margin: 0;
  float: none;
}

.right-search-pane .vue-select-image__thumbnail {
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 210px;
  padding: 5px;
  background: #1b1e25;
  border: 2px solid #2d313d;
  border-radius: 8px;
  box-shadow: none;
  transition: all 0.15s ease-in-out;
  overflow: hidden;
}

.right-search-pane .vue-select-image__thumbnail:hover {
  border-color: #6b7280;
}

.right-search-pane .vue-select-image__thumbnail--selected {
  background: rgba(121, 87, 213, 0.25);
  border-color: #7957d5;
  box-shadow: 0 0 0 2px rgba(121, 87, 213, 0.4);
}

.right-search-pane .vue-select-image__thumbnail--disabled {
  background: rgba(16, 185, 129, 0.15);
  border-color: #10b981;
  cursor: not-allowed;
}

.right-search-pane .vue-select-image__thumbnail--disabled > .vue-select-image__img {
  opacity: 0.45;
}

.right-search-pane .vue-select-image__img {
  -webkit-user-drag: none;
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  margin: 0 auto;
}

.action-btn.is-active-help {
  background: #2b3b4c;
  border-color: #00a8e1;
  color: #ffffff;
}

.bookmarklet-help-box {
  margin-top: 0.55rem;
  padding: 0.6rem 0.75rem;
  border-radius: 6px;
  background: #16202a;
  border: 1px solid #2b3b4c;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.bookmarklet-help-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.bookmarklet-help-text {
  font-size: 0.75rem;
  color: #cbd5e1;
  line-height: 1.4;
  flex: 1 1 260px;
}

.bookmarklet-actions {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.bookmarklet-drag-link {
  text-decoration: none;
}

.manual-import-row {
  display: flex;
  align-items: flex-end;
  gap: 0.5rem;
}

.manual-import-textarea {
  flex: 1;
  background: #0f171e;
  color: #e2e8f0;
  border: 1px solid #2b3b4c;
  border-radius: 5px;
  padding: 0.35rem 0.5rem;
  font-size: 0.75rem;
  resize: vertical;
}
</style>
