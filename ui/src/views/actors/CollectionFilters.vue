<template>
  <aside class="amz-filters">
    <!-- ヘッダ & クリア -->
    <div class="amz-header">
      <div class="amz-header-title">
        <b-icon pack="mdi" icon="filter-variant" size="is-small" />
        <span>絞り込み</span>
        <span v-if="activeFilterCount > 0" class="amz-count-badge">{{ activeFilterCount }}</span>
      </div>
      <div class="amz-header-actions">
        <button
          type="button"
          class="amz-enrich-all-btn"
          :disabled="loadingUnassigned"
          title="女優未設定かつ再生可能なシーンをダイアログで一覧表示"
          @click="openUnassignedScenes"
        >
          {{ loadingUnassigned ? '読込中...' : '女優未設定リスト' }}
        </button>
        <button
          type="button"
          class="amz-enrich-all-btn"
          title="複数の女優レコードを1つに統合（マージ）"
          @click="showMergeModal = true"
        >
          女優統合
        </button>
        <button
          type="button"
          class="amz-enrich-all-btn"
          :disabled="enrichingAll"
          title="カップ・3サイズ未設定の女優をDMM/JAVDatabaseから一括補完"
          @click="enrichAllMissing"
        >
          {{ enrichingAll ? '補完開始...' : 'サイズ一括補完' }}
        </button>
        <button
          v-if="activeFilterCount > 0"
          type="button"
          class="amz-clear-btn"
          @click="clearAllFilters"
        >
          すべてクリア
        </button>
      </div>
    </div>

    <!-- 並び替え (Sort) -->
    <div class="amz-section">
      <div class="amz-section-head is-static">
        <span class="amz-section-title">並び替え</span>
      </div>
      <div class="amz-section-body">
        <div class="select is-small is-fullwidth amz-select">
          <select v-model="sort">
            <option value="name_asc">↑ {{ $t("Name") }}</option>
            <option value="name_desc">↓ {{ $t("Name") }}</option>
            <option value="furigana_asc">↑ {{ $t("Furigana") }}</option>
            <option value="furigana_desc">↓ {{ $t("Furigana") }}</option>
            <option value="birthday_desc">↓ {{ $t("Birthdate") }}</option>
            <option value="birthday_asc">↑ {{ $t("Birthdate") }}</option>
            <option value="rating_desc">↓ {{ $t("Rating") }}</option>
            <option value="rating_asc">↑ {{ $t("Rating") }}</option>
            <option value="scene_rating_desc">↓ {{ $t("Average Scene Rating") }}</option>
            <option value="added_desc">↓ {{ $t("Added date") }}</option>
            <option value="added_asc">↑ {{ $t("Added date") }}</option>
            <option value="modified_desc">↓ {{ $t("Modified date") }}</option>
            <option value="modified_asc">↑ {{ $t("Modified date") }}</option>
            <option value="scene_release_desc">↓ {{ $t("Scene Released Date") }}</option>
            <option value="scene_added_desc">↓ {{ $t("Scene Added Date") }}</option>
            <option value="file_added_desc">↓ {{ $t("File Added Date") }}</option>
            <option value="scene_available_desc">↓ {{ $t("Available Scene Count") }}</option>
            <option value="scene_count_desc">↓ {{ $t("Scene Count") }}</option>
            <option value="random">↯ {{ $t("Random") }}</option>
          </select>
        </div>
        <div class="amz-list-icon-row">
          <button
            type="button"
            class="amz-list-icon-btn is-watchlist"
            :class="{ 'is-selected': lists.includes('watchlist') }"
            :title="$t('Watchlist')"
            @click="toggleListFilter('watchlist')"
          >
            <b-icon pack="mdi" :icon="lists.includes('watchlist') ? 'calendar-check' : 'calendar-blank'" size="is-small" />
            <span>{{ $t('Watchlist') }}</span>
          </button>
          <button
            type="button"
            class="amz-list-icon-btn is-favourite"
            :class="{ 'is-selected': lists.includes('favourite') }"
            :title="$t('Favourite')"
            @click="toggleListFilter('favourite')"
          >
            <b-icon pack="mdi" :icon="lists.includes('favourite') ? 'heart' : 'heart-outline'" size="is-small" />
            <span>{{ $t('Favourite') }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- シーン名・シーンID検索 -->
    <div class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('sceneSearch')">
        <span class="amz-section-title">
          シーン検索
          <span v-if="sceneTitle || sceneId" class="amz-inline-val">
            {{ (sceneTitle ? 1 : 0) + (sceneId ? 1 : 0) }}
          </span>
        </span>
        <span class="amz-chevron">{{ sections.sceneSearch ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.sceneSearch" class="amz-section-body amz-scene-search-body">
        <div class="amz-search-input-wrap">
          <input
            v-model="sceneTitleInput"
            type="text"
            class="amz-search-input"
            placeholder="シーン名（部分一致）"
            @input="scheduleSceneSearch"
            @keyup.enter="applySceneSearchNow"
          />
          <button
            v-if="sceneTitleInput"
            type="button"
            class="amz-input-clear"
            title="クリア"
            @click="clearSceneSearchField('sceneTitle')"
          >
            &times;
          </button>
        </div>
        <div class="amz-search-input-wrap">
          <input
            v-model="sceneIdInput"
            type="text"
            class="amz-search-input"
            placeholder="シーンID（例: DSVR-1786）"
            @input="scheduleSceneSearch"
            @keyup.enter="applySceneSearchNow"
          />
          <button
            v-if="sceneIdInput"
            type="button"
            class="amz-input-clear"
            title="クリア"
            @click="clearSceneSearchField('sceneId')"
          >
            &times;
          </button>
        </div>
      </div>
    </div>

    <!-- カップサイズ (複数選択) -->
    <div class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('cupSizes')">
        <span class="amz-section-title">
          カップサイズ
          <span v-if="cupSizes.length > 0" class="amz-inline-val">{{ cupSizes.length }}</span>
        </span>
        <span class="amz-chevron">{{ sections.cupSizes ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.cupSizes" class="amz-section-body">
        <div class="amz-genre-pills amz-cup-pills">
          <button
            v-for="cup in cupSizeOptions"
            :key="cup"
            type="button"
            class="amz-genre-pill amz-cup-pill"
            :class="{ 'is-selected': cupSizes.includes(cup) }"
            @click="toggleCupSize(cup)"
          >
            {{ cup === '__UNSET__' ? '未設定' : cup }}
          </button>
        </div>
      </div>
    </div>

    <!-- バストタイプ (Bust Tags) -->
    <div class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('bustTags')">
        <span class="amz-section-title">
          バストタイプ
          <span v-if="selectedBustTagsCount > 0" class="amz-inline-val">{{ selectedBustTagsCount }}</span>
        </span>
        <span class="amz-chevron">{{ sections.bustTags ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.bustTags" class="amz-section-body">
        <div class="amz-genre-pills">
          <button
            v-for="tag in bustGenreOptions"
            :key="tag"
            type="button"
            class="amz-genre-pill"
            :class="{ 'is-selected': tags.includes(tag) }"
            @click="toggleActorTag(tag)"
          >
            {{ tag === '__UNSET_BUST__' ? '未設定' : tag }}
          </button>
        </div>
      </div>
    </div>

    <!-- 女優タグ (Genre Tags) -->
    <div class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('actorTags')">
        <span class="amz-section-title">
          女優タグ
          <span v-if="selectedGeneralTagsCount > 0" class="amz-inline-val">{{ selectedGeneralTagsCount }}</span>
        </span>
        <span class="amz-chevron">{{ sections.actorTags ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.actorTags" class="amz-section-body">
        <div class="amz-genre-pills">
          <button
            v-for="tag in actorGenreOptions"
            :key="tag"
            type="button"
            class="amz-genre-pill"
            :class="{ 'is-selected': tags.includes(tag) }"
            @click="toggleActorTag(tag)"
          >
            {{ tag }}
          </button>
        </div>
      </div>
    </div>

    <!-- 作品タグ (Scene Genre Tags) -->
    <div class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('sceneTags')">
        <span class="amz-section-title">
          作品タグ
          <span v-if="sceneTags.length > 0" class="amz-inline-val">{{ sceneTags.length }}</span>
        </span>
        <span class="amz-chevron">{{ sections.sceneTags ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.sceneTags" class="amz-section-body">
        <div class="amz-genre-pills">
          <button
            v-for="tag in sceneGenreOptions"
            :key="`scene-tag-${tag}`"
            type="button"
            class="amz-genre-pill"
            :class="{ 'is-selected': sceneTags.includes(tag) }"
            @click="toggleSceneTag(tag)"
          >
            {{ tag }}
          </button>
        </div>
      </div>
    </div>

    <!-- シーン有無 (ダイレクト選択) -->
    <div class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('scenePresence')">
        <span class="amz-section-title">
          シーン有無
          <span v-if="scenePresenceMode !== 'all'" class="amz-inline-val">
            {{ scenePresenceMode === 'with' ? 'あり' : 'なし' }}
          </span>
        </span>
        <span class="amz-chevron">{{ sections.scenePresence ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.scenePresence" class="amz-section-body">
        <div class="amz-seg-row">
          <button
            type="button"
            class="amz-seg-btn"
            :class="{ 'is-selected': scenePresenceMode === 'all' }"
            @click="setScenePresence('all')"
          >
            すべて
          </button>
          <button
            type="button"
            class="amz-seg-btn"
            :class="{ 'is-selected': scenePresenceMode === 'with' }"
            @click="setScenePresence('with')"
          >
            あり
          </button>
          <button
            type="button"
            class="amz-seg-btn"
            :class="{ 'is-selected': scenePresenceMode === 'without' }"
            @click="setScenePresence('without')"
          >
            なし
          </button>
        </div>
        <label class="amz-check-row mt-1">
          <input type="checkbox" v-model="onlyAvailableScenes" />
          <span>視聴可能シーンありのみ</span>
        </label>
      </div>
    </div>

    <!-- 評価フィルタ (有効/無効スイッチ + 未 + ★1〜★5 クリック/ドラッグ範囲指定) -->
    <div class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('rating')">
        <span class="amz-section-title">
          評価
          <span v-if="activeRatingFilterCount > 0" class="amz-inline-val">{{ activeRatingFilterCount }}</span>
        </span>
        <span class="amz-chevron">{{ sections.rating ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.rating" class="amz-section-body">
        <div
          v-for="item in ratingFilterCriteria"
          :key="`rating-filter-${item.key}`"
          class="amz-rating-group"
          :class="{ 'is-disabled': !isRatingFilterEnabled(item.key) }"
        >
          <div class="amz-rating-head">
            <span class="amz-rating-label">{{ item.label }}</span>
            <div class="amz-rating-head-actions">
              <button
                type="button"
                class="amz-rating-clear-btn"
                :disabled="getRatingFilterValues(item.key).length === 0"
                title="選択をクリア"
                @click="clearRatingFilter(item.key)"
              >
                クリア
              </button>
              <button
                type="button"
                role="switch"
                :aria-checked="isRatingFilterEnabled(item.key)"
                :title="isRatingFilterEnabled(item.key) ? 'フィルタ有効' : 'フィルタ無効'"
                class="amz-rating-switch"
                :class="{ 'is-on': isRatingFilterEnabled(item.key) }"
                @click="toggleRatingFilterEnabled(item.key)"
              >
                <span class="amz-rating-switch-knob"></span>
              </button>
            </div>
          </div>
          <div class="amz-rating-row-controls">
            <button
              type="button"
              class="amz-unrated-btn"
              :class="{
                'is-selected': isRatingValueSelected(item.key, 0),
                'is-disabled': !isRatingFilterEnabled(item.key)
              }"
              @click="toggleUnratedValue(item.key)"
            >
              未
            </button>

            <div
              class="amz-star-track"
              :class="{ 'is-disabled': !isRatingFilterEnabled(item.key) }"
              @pointerdown.prevent="onStarTrackPointerDown(item.key, $event)"
            >
              <div
                v-if="getDisplayedStarRange(item.key)"
                class="amz-star-range-pill"
                :class="{ 'is-dragging': isDraggingKey(item.key) }"
                :style="getStarRangeStyle(item.key)"
              ></div>
              <span
                v-for="star in [1, 2, 3, 4, 5]"
                :key="`${item.key}-star-${star}`"
                class="amz-star-step"
                :class="{ 'is-selected': isStarInDisplayedRange(item.key, star) }"
              >★{{ star }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 女優・サイト・属性フィルタ -->
    <div v-if="Object.keys(filters).length !== 0" class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('tags')">
        <span class="amz-section-title">
          女優・サイト・属性
          <span v-if="cast.length + sites.length + attributes.length > 0" class="amz-inline-val">
            {{ cast.length + sites.length + attributes.length }}
          </span>
        </span>
        <span class="amz-chevron">{{ sections.tags ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.tags" class="amz-section-body amz-tag-fields">
        <div class="amz-field-label">{{ $t('Cast') }}</div>
        <b-taginput
          v-model="cast"
          size="is-small"
          autocomplete
          :data="filteredCast"
          placeholder="女優名を入力..."
          @typing="getFilteredCast"
        >
          <template slot-scope="props">{{ props.option }}</template>
          <template slot="empty">{{ $t("No matching cast") }}</template>
          <template #selected="props">
            <b-tag
              v-for="(tag, index) in props.tags"
              :type="tag.charAt(0)=='!' ? 'is-danger': (tag.charAt(0)=='&' ? 'is-success' : '')"
              :key="tag+index"
              size="is-small"
              :tabstop="false"
              closable
              @close="cast=cast.filter(e => e !== tag)"
              @click="toggle2Way(tag,index,'cast')"
            >
              <b-icon pack="mdi" v-if="tag.charAt(0)=='!'" icon="minus-circle-outline" size="is-small" class="tagicon" />
              <b-icon pack="mdi" v-if="tag.charAt(0)=='&'" icon="plus-circle-outline" size="is-small" class="tagicon" />
              {{ removeConditionPrefix(tag) }}
            </b-tag>
          </template>
        </b-taginput>

        <div class="amz-field-label mt-2">{{ $t('Site') }}</div>
        <b-taginput
          v-model="sites"
          size="is-small"
          autocomplete
          :data="filteredSites"
          placeholder="サイト名を入力..."
          @typing="getFilteredSites"
        >
          <template slot-scope="props">{{ props.option }}</template>
          <template slot="empty">{{ $t("No matching sites") }}</template>
          <template #selected="props">
            <b-tag
              v-for="(tag, index) in props.tags"
              :type="tag.charAt(0)=='!' ? 'is-danger': (tag.charAt(0)=='&' ? 'is-success' : '')"
              :key="tag+index"
              size="is-small"
              :tabstop="false"
              closable
              @close="sites=sites.filter(e => e !== tag)"
              @click="toggle3way(tag,index,'sites')"
            >
              <b-icon pack="mdi" v-if="tag.charAt(0)=='!'" icon="minus-circle-outline" size="is-small" class="tagicon" />
              {{ removeConditionPrefix(tag) }}
            </b-tag>
          </template>
        </b-taginput>

        <div class="amz-field-label mt-2">{{ $t('Attributes') }}</div>
        <b-taginput
          v-model="attributes"
          size="is-small"
          autocomplete
          :data="filteredAttributes"
          placeholder="属性を入力..."
          @typing="getFilteredAttributes"
        >
          <template slot-scope="props">{{ props.option }}</template>
          <template slot="empty">{{ $t("No matching attributes") }}</template>
          <template #selected="props">
            <b-tag
              v-for="(tag, index) in props.tags"
              :type="tag.charAt(0)=='!' ? 'is-danger': (tag.charAt(0)=='&' ? 'is-success' : '')"
              :key="tag+index"
              size="is-small"
              :tabstop="false"
              closable
              @close="attributes=attributes.filter(e => e !== tag)"
              @click="toggle3way(tag,index,'attributes')"
            >
              <b-icon pack="mdi" v-if="tag.charAt(0)=='!'" icon="minus-circle-outline" size="is-small" class="tagicon" />
              <b-icon pack="mdi" v-if="tag.charAt(0)=='&'" icon="plus-circle-outline" size="is-small" class="tagicon" />
              {{ removeConditionPrefix(tag) }}
            </b-tag>
          </template>
        </b-taginput>
      </div>
    </div>

    <!-- 作品数・保有数 -->
    <div v-if="Object.keys(filters).length !== 0" class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('counts')">
        <span class="amz-section-title">作品数・保有数</span>
        <span class="amz-chevron">{{ sections.counts ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.counts" class="amz-section-body">
        <div class="amz-range-row">
          <div class="amz-range-head">
            <span>{{ $t("Scenes") }}</span>
            <span class="amz-range-val">{{ scenecounts[0] }} – {{ scenecounts[1] }}</span>
          </div>
          <b-slider :min="0" :max="150" :step="1" :tooltip="true" size="is-small" v-model="scenecounts" lazy />
        </div>
        <div class="amz-range-row">
          <div class="amz-range-head">
            <span>{{ $t("Available") }}</span>
            <span class="amz-range-val">{{ avails[0] }} – {{ avails[1] }}</span>
          </div>
          <b-slider :min="0" :max="150" :step="1" :tooltip="true" size="is-small" v-model="avails" lazy />
        </div>
      </div>
    </div>

    <!-- プロフィール範囲 (年齢・身長・体重) -->
    <div v-if="Object.keys(filters).length !== 0" class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('profile')">
        <span class="amz-section-title">年齢・身長・体重</span>
        <span class="amz-chevron">{{ sections.profile ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.profile" class="amz-section-body">
        <div class="amz-range-row">
          <div class="amz-range-head">
            <span>{{ $t("Age") }}</span>
            <span class="amz-range-val">{{ ages[0] }} – {{ ages[1] }}</span>
          </div>
          <b-slider :min="18" :max="100" :step="1" :tooltip="true" size="is-small" v-model="ages" lazy />
        </div>
        <div class="amz-range-row">
          <div class="amz-range-head">
            <span>{{ $t("Height") }}</span>
            <span class="amz-range-val">{{ heights[0] }} – {{ heights[1] }}</span>
          </div>
          <b-slider :min="120" :max="220" :step="1" :tooltip="true" size="is-small" v-model="heights" lazy />
        </div>
        <div class="amz-range-row">
          <div class="amz-range-head">
            <span>{{ $t("Weight") }}</span>
            <span class="amz-range-val">{{ weights[0] }} – {{ weights[1] }}</span>
          </div>
          <b-slider :min="25" :max="150" :step="1" :tooltip="true" size="is-small" v-model="weights" lazy />
        </div>
      </div>
    </div>

    <!-- 保存済み検索 -->
    <div class="amz-section">
      <button type="button" class="amz-section-head" @click="toggleSection('saved')">
        <span class="amz-section-title">保存済み検索</span>
        <span class="amz-chevron">{{ sections.saved ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.saved" class="amz-section-body">
        <SavedSearch />
      </div>
    </div>

    <!-- AKAグループ -->
    <div class="amz-section amz-section-last">
      <button type="button" class="amz-section-head" @click="toggleSection('aka')">
        <span class="amz-section-title">AKA グループ</span>
        <span class="amz-chevron">{{ sections.aka ? '▾' : '▸' }}</span>
      </button>
      <div v-show="sections.aka" class="amz-section-body">
        <b-field>
          <b-tooltip position="is-right" :label="$t('New Aka Group. Select 2 or more actors in the Cast filter')" multilined :delay="200">
            <button class="button is-small is-outlined" @click="createAkaGroup" :disabled="disableNewAkaGroup">
              <b-icon pack="mdi" icon="account-multiple-plus-outline" size="is-small" />
            </button>
          </b-tooltip>
          <b-tooltip position="is-right" :label="$t('Select the Aka Group to delete in the Cast Filter')" multilined :delay="200">
            <button class="button is-small is-outlined" @click="deleteAkaGroup" :disabled="disableDeleteAkaGroup">
              <b-icon pack="mdi" icon="delete-outline" size="is-small" />
            </button>
          </b-tooltip>
          <b-tooltip position="is-bottom" :label="$t('Add Cast to Aka Group. Select the Aka group and Actors to add in the Cast Filter')" multilined :delay="200">
            <button class="button is-small is-outlined" @click="addToAkaGroup" :disabled="disableAddToAkaGroup">
              <b-icon pack="mdi" icon="account-plus-outline" size="is-small" />
            </button>
          </b-tooltip>
          <b-tooltip position="is-bottom" :label="$t('Remove Cast from Aka Group. Select the Aka group and Actors to remove in the Cast Filter')" multilined :delay="200">
            <button class="button is-small is-outlined" @click="removeFromAkaGroup" :disabled="disableRemoveFromAkaGroup">
              <b-icon pack="mdi" icon="account-minus-outline" size="is-small" />
            </button>
          </b-tooltip>
        </b-field>
      </div>
    </div>

    <MergeActorsModal
      :active="showMergeModal"
      @close="showMergeModal = false"
      @merged="onActorsMerged"
    />
  </aside>
</template>

<script>
import SavedSearch from './SavedSearch'
import MergeActorsModal from './MergeActorsModal.vue'
import ky from 'ky'
import { SCENE_GENRE_OPTIONS } from '@/components/SceneRatings'

export default {
  name: 'CollectionFilters',
  components: { SavedSearch, MergeActorsModal },
  watch: {
    sceneTitle (val) {
      if ((this.sceneTitleInput || '').trim() !== val) {
        this.sceneTitleInput = val
      }
    },
    sceneId (val) {
      if ((this.sceneIdInput || '').trim() !== val) {
        this.sceneIdInput = val
      }
    }
  },
  mounted () {
    this.$store.dispatch('actorList/filters')
    this.$store.dispatch('actorList/loadRatingWeights')
    this.fetchFilters()
  },
  beforeDestroy () {
    this.cleanupRatingDragListeners()
    if (this.sceneSearchTimer) {
      clearTimeout(this.sceneSearchTimer)
      this.sceneSearchTimer = null
    }
  },
  data () {
    return {
      filteredCast: [],
      filteredSites: [],
      filteredAttributes: [],
      enrichingAll: false,
      loadingUnassigned: false,
      showMergeModal: false,
      ratingDrag: null,
      sceneTitleInput: (this.$store.state.actorList.filters && this.$store.state.actorList.filters.scene_title) || '',
      sceneIdInput: (this.$store.state.actorList.filters && this.$store.state.actorList.filters.scene_id) || '',
      sceneSearchTimer: null,
      bustGenreOptions: ['爆乳', '美乳', 'やわ乳', '乳首', '美乳輪', '__UNSET_BUST__'],
      actorGenreOptions: ['美少女', 'お姉さん', '人妻', '癒し', 'エロ', 'グラマー', '肉感', 'ハーフ', '欧米'],
      sceneGenreOptions: SCENE_GENRE_OPTIONS,
      sections: {
        sceneSearch: true,
        cupSizes: true,
        bustTags: true,
        actorTags: true,
        sceneTags: true,
        scenePresence: true,
        lists: true,
        rating: true,
        sceneRating: true,
        tags: true,
        counts: false,
        profile: false,
        saved: false,
        aka: false
      }
    }
  },
  methods: {
    onActorsMerged () {
      this.$store.dispatch('actorList/filters')
      this.$store.dispatch('actorList/load', { offset: 0 })
    },
    async openUnassignedScenes () {
      if (this.loadingUnassigned) return
      this.loadingUnassigned = true
      try {
        const res = await ky.get('/api_custom/actor/unassigned_scenes', {
          searchParams: { page: 1, limit: 20 },
          timeout: 30000
        }).json()
        const scenes = res && Array.isArray(res.scenes) ? res.scenes : []
        const total = res && typeof res.total === 'number' ? res.total : scenes.length
        if (total === 0 || scenes.length === 0) {
          this.$buefy.toast.open({
            message: '女優未設定の再生可能シーンはありません',
            type: 'is-info',
            duration: 3000
          })
          return
        }
        const virtualActor = {
          id: '__UNASSIGNED__',
          is_unassigned: true,
          name: 'Unknown',
          furigana: '女優未設定',
          image_url: '',
          face_image_url: '',
          image_arr: '',
          star_rating: 0,
          cup_size: '',
          band_size: 0,
          waist_size: 0,
          hip_size: 0,
          height: 0,
          unassigned_total: total,
          scenes: scenes
        }
        this.$store.commit('overlay/showActorCollection', {
          actor: virtualActor,
          actors: []
        })
      } catch (e) {
        this.$buefy.toast.open({
          message: '女優未設定シーンの取得に失敗しました',
          type: 'is-danger',
          duration: 4000
        })
      } finally {
        this.loadingUnassigned = false
      }
    },
    toggleSection (key) {
      this.sections[key] = !this.sections[key]
    },
    getRatingFilterValues (key) {
      const rf = this.$store.state.actorList.filters.rating_filters
      if (!rf || !Array.isArray(rf[key])) {
        return [0, 1, 2, 3, 4, 5]
      }
      return rf[key]
    },
    isRatingFilterEnabled (key) {
      const en = this.$store.state.actorList.filters.rating_filter_enabled
      if (!en || typeof en[key] !== 'boolean') {
        return false
      }
      return en[key]
    },
    clearRatingFilter (key) {
      const f = this.$store.state.actorList.filters
      if (!f.rating_filters) {
        this.$set(f, 'rating_filters', {})
      }
      this.$set(f.rating_filters, key, [])
      if (this.isRatingFilterEnabled(key)) {
        this.reloadList()
      }
    },
    toggleRatingFilterEnabled (key) {
      const f = this.$store.state.actorList.filters
      if (!f.rating_filter_enabled) {
        this.$set(f, 'rating_filter_enabled', {})
      }
      this.$set(f.rating_filter_enabled, key, !this.isRatingFilterEnabled(key))
      this.reloadList()
    },
    isRatingValueSelected (key, val) {
      return this.getRatingFilterValues(key).includes(val)
    },
    getSelectedStars (key) {
      return this.getRatingFilterValues(key).filter(v => v >= 1 && v <= 5).sort((a, b) => a - b)
    },
    isDraggingKey (key) {
      return Boolean(this.ratingDrag && this.ratingDrag.key === key)
    },
    getDisplayedStarRange (key) {
      if (this.isDraggingKey(key)) {
        const min = Math.min(this.ratingDrag.startStar, this.ratingDrag.currentStar)
        const max = Math.max(this.ratingDrag.startStar, this.ratingDrag.currentStar)
        return { min, max }
      }
      const stars = this.getSelectedStars(key)
      if (!stars.length) return null
      return { min: stars[0], max: stars[stars.length - 1] }
    },
    isStarInDisplayedRange (key, star) {
      if (this.isDraggingKey(key)) {
        const r = this.getDisplayedStarRange(key)
        return Boolean(r && star >= r.min && star <= r.max)
      }
      return this.getSelectedStars(key).includes(star)
    },
    getStarRangeStyle (key) {
      const r = this.getDisplayedStarRange(key)
      if (!r) return {}
      const leftPct = (r.min - 1) * 20
      const widthPct = (r.max - r.min + 1) * 20
      return {
        left: `${leftPct}%`,
        width: `${widthPct}%`
      }
    },
    toggleUnratedValue (key) {
      const current = this.getRatingFilterValues(key)
      const hasUnrated = current.includes(0)
      const stars = current.filter(v => v >= 1 && v <= 5)
      const next = hasUnrated ? stars : [0, ...stars]
      this.setRatingFilterValues(key, next, true)
    },
    starFromClientX (clientX, rect) {
      if (!rect || rect.width <= 0) return 1
      const rel = (clientX - rect.left) / rect.width
      return Math.min(5, Math.max(1, Math.floor(rel * 5) + 1))
    },
    onStarTrackPointerDown (key, event) {
      if (event.button !== undefined && event.button !== 0) return
      const rect = event.currentTarget.getBoundingClientRect()
      const star = this.starFromClientX(event.clientX, rect)
      this.ratingDrag = {
        key,
        startStar: star,
        currentStar: star,
        moved: false,
        rect
      }
      window.addEventListener('pointermove', this.onStarTrackPointerMove)
      window.addEventListener('pointerup', this.onStarTrackPointerUp)
      window.addEventListener('pointercancel', this.onStarTrackPointerUp)
    },
    onStarTrackPointerMove (event) {
      if (!this.ratingDrag) return
      const star = this.starFromClientX(event.clientX, this.ratingDrag.rect)
      if (star !== this.ratingDrag.currentStar) {
        this.ratingDrag.moved = true
        this.ratingDrag.currentStar = star
      }
    },
    onStarTrackPointerUp () {
      this.cleanupRatingDragListeners()
      if (!this.ratingDrag) return
      const { key, startStar, currentStar, moved } = this.ratingDrag
      this.ratingDrag = null

      let newStars
      if (!moved) {
        const currentStars = this.getSelectedStars(key)
        if (currentStars.length === 1 && currentStars[0] === startStar) {
          newStars = []
        } else {
          newStars = [startStar]
        }
      } else {
        const min = Math.min(startStar, currentStar)
        const max = Math.max(startStar, currentStar)
        newStars = []
        for (let s = min; s <= max; s++) {
          newStars.push(s)
        }
      }

      const hasUnrated = this.isRatingValueSelected(key, 0)
      const next = [...(hasUnrated ? [0] : []), ...newStars]
      this.setRatingFilterValues(key, next, true)
    },
    cleanupRatingDragListeners () {
      window.removeEventListener('pointermove', this.onStarTrackPointerMove)
      window.removeEventListener('pointerup', this.onStarTrackPointerUp)
      window.removeEventListener('pointercancel', this.onStarTrackPointerUp)
    },
    setRatingFilterValues (key, values, ensureEnabled = false) {
      const f = this.$store.state.actorList.filters
      if (!f.rating_filters) {
        this.$set(f, 'rating_filters', {})
      }
      this.$set(f.rating_filters, key, [...values])
      if (ensureEnabled) {
        if (!f.rating_filter_enabled) {
          this.$set(f, 'rating_filter_enabled', {})
        }
        this.$set(f.rating_filter_enabled, key, true)
      }
      this.reloadList()
    },
    formatRatingChipText (vals) {
      if (!vals || vals.length === 0) return '未選択'
      const parts = []
      if (vals.includes(0)) parts.push('未')
      const stars = vals.filter(v => v >= 1 && v <= 5).sort((a, b) => a - b)
      if (stars.length === 1) {
        parts.push(`★${stars[0]}`)
      } else if (stars.length > 1) {
        parts.push(`★${stars[0]}〜★${stars[stars.length - 1]}`)
      }
      return parts.join(', ')
    },
    async enrichAllMissing () {
      if (this.enrichingAll) return
      this.enrichingAll = true
      try {
        const res = await ky.post('/api_custom/actor/enrich_all', {
          json: {},
          timeout: 15000
        }).json()
        if (res && res.started) {
          this.$buefy.toast.open({
            message: `バックグラウンドで ${res.total} 人のプロフィール補完を開始しました`,
            type: 'is-success',
            duration: 4000
          })
        } else {
          this.$buefy.toast.open({
            message: (res && res.message) || '現在バックグラウンドで実行中です',
            type: 'is-info'
          })
        }
      } catch (e) {
        this.$buefy.toast.open({ message: '一括補完の開始に失敗しました', type: 'is-danger' })
      } finally {
        this.enrichingAll = false
      }
    },
    setScenePresence (mode) {
      if (mode === 'with') {
        this.scenecounts = [1, 150]
      } else if (mode === 'without') {
        this.scenecounts = [0, 0]
      } else {
        this.scenecounts = [0, 150]
      }
    },
    scheduleSceneSearch () {
      if (this.sceneSearchTimer) {
        clearTimeout(this.sceneSearchTimer)
      }
      this.sceneSearchTimer = setTimeout(() => {
        this.sceneSearchTimer = null
        this.applySceneSearchNow()
      }, 350)
    },
    applySceneSearchNow () {
      if (this.sceneSearchTimer) {
        clearTimeout(this.sceneSearchTimer)
        this.sceneSearchTimer = null
      }
      const nextTitle = (this.sceneTitleInput || '').trim()
      const nextId = (this.sceneIdInput || '').trim()
      const f = this.$store.state.actorList.filters
      if ((f.scene_title || '') === nextTitle && (f.scene_id || '') === nextId) {
        return
      }
      this.$set(f, 'scene_title', nextTitle)
      this.$set(f, 'scene_id', nextId)
      this.reloadList()
    },
    clearSceneSearchField (field) {
      if (field === 'sceneTitle') {
        this.sceneTitleInput = ''
      } else {
        this.sceneIdInput = ''
      }
      this.applySceneSearchNow()
    },
    toggleListFilter (item) {
      if (this.lists.includes(item)) {
        this.lists = this.lists.filter(v => v !== item)
      } else {
        this.lists = [...this.lists, item]
      }
    },
    toggleActorTag (tag) {
      if (this.tags.includes(tag)) {
        this.tags = this.tags.filter(t => t !== tag)
      } else {
        let next = [...this.tags]
        if (tag === '__UNSET_BUST__') {
          next = next.filter(t => !this.bustGenreOptions.includes(t))
        } else if (this.bustGenreOptions.includes(tag)) {
          next = next.filter(t => t !== '__UNSET_BUST__')
        }
        next.push(tag)
        this.tags = next
      }
    },
    toggleSceneTag (tag) {
      if (this.sceneTags.includes(tag)) {
        this.sceneTags = this.sceneTags.filter(t => t !== tag)
      } else {
        this.sceneTags = [...this.sceneTags, tag]
      }
    },
    toggleCupSize (cup) {
      if (this.cupSizes.includes(cup)) {
        this.cupSizes = this.cupSizes.filter(c => c !== cup)
      } else {
        this.cupSizes = [...this.cupSizes, cup]
      }
    },
    clearAllFilters () {
      const f = this.$store.state.actorList.filters
      f.lists = []
      f.tags = []
      this.$set(f, 'scene_tags', [])
      this.$set(f, 'scene_title', '')
      this.$set(f, 'scene_id', '')
      this.sceneTitleInput = ''
      this.sceneIdInput = ''
      if (this.sceneSearchTimer) {
        clearTimeout(this.sceneSearchTimer)
        this.sceneSearchTimer = null
      }
      this.$set(f, 'cup_sizes', [])
      f.cast = []
      f.sites = []
      f.attributes = []
      f.jumpTo = ''
      f.min_age = 0
      f.max_age = 100
      f.min_height = 120
      f.max_height = 220
      f.min_weight = 25
      f.max_weight = 150
      f.min_count = 1
      f.max_count = 150
      f.min_avail = 0
      f.max_avail = 150
      f.min_rating = 0
      f.max_rating = 5
      f.min_scene_rating = 0
      f.max_scene_rating = 5
      this.$set(f, 'rating_filters', {
        star_rating: [0, 1, 2, 3, 4, 5],
        scene_rating: [0, 1, 2, 3, 4, 5],
        rating_face: [0, 1, 2, 3, 4, 5],
        rating_bust: [0, 1, 2, 3, 4, 5],
        rating_style: [0, 1, 2, 3, 4, 5],
        rating_vibe: [0, 1, 2, 3, 4, 5],
        rating_erotic: [0, 1, 2, 3, 4, 5],
        rating_preference: [0, 1, 2, 3, 4, 5]
      })
      this.$set(f, 'rating_filter_enabled', {
        star_rating: false,
        scene_rating: false,
        rating_face: false,
        rating_bust: false,
        rating_style: false,
        rating_vibe: false,
        rating_erotic: false,
        rating_preference: false
      })
      this.reloadList(true)
    },
    reloadList (keepView = false) {
      const currentView = this.$store.state.actorList.collectionView
      if (!keepView && currentView !== 'distribution' && currentView !== 'gallery') {
        this.$store.commit('actorList/setCollectionView', 'results')
      }
      const st = Object.assign({}, this.$store.state.actorList.filters)
      delete st.cardSize
      const q = Buffer.from(JSON.stringify(st)).toString('base64')
      const targetRoute = this.$route && this.$route.name === 'actorsCollection' ? 'actorsCollection' : 'actors'
      this.$router.push({
        name: targetRoute,
        query: { q }
      }).catch(() => {
        this.$store.dispatch('actorList/load', { offset: 0 })
      })
    },
    getFilteredCast (text) {
      const castList = this.filters.cast || []
      const startWithText = castList.filter(option => (
        (option.toString().toLowerCase().indexOf(text.toLowerCase()) === 0 || option.toString().toLowerCase().indexOf('aka:' + text.toLowerCase()) === 0) &&
        !this.cast.some(entry => this.removeConditionPrefix(entry.toString()) === option.toString())
      ))
      const containsText = castList.filter(option => (
        option.toString().toLowerCase().indexOf(text.toLowerCase()) > 0 &&
        !this.cast.some(entry => this.removeConditionPrefix(entry.toString()) === option.toString())
      ))
      this.filteredCast = startWithText.concat(containsText)
    },
    getFilteredSites (text) {
      const siteList = this.filters.sites || []
      this.filteredSites = siteList.filter(option => (
        option.toString().toLowerCase().indexOf(text.toLowerCase()) >= 0 &&
        !this.sites.some(entry => this.removeConditionPrefix(entry.toString()) === option.toString())
      ))
    },
    getFilteredAttributes (text) {
      const attrList = this.filters.attributes || []
      this.filteredAttributes = attrList.filter(option => (
        option.toString().toLowerCase().indexOf(text.toLowerCase()) >= 0 &&
        !this.attributes.some(entry => this.removeConditionPrefix(entry.toString()) === option.toString())
      ))
    },
    createAkaGroup () {
      this.$store.state.actorList.isLoading = true
      ky.post('/api/aka/create', { json: { actorList: this.cast } }).json().then(data => {
        this.cast.push(data.akas.aka_actor.name)
        this.$store.dispatch('actorList/filters')
        this.reloadList()
        if (data.status !== '') {
          this.$buefy.toast.open({ message: `Warning:  ${data.status}`, type: 'is-warning', duration: 5000 })
        }
        this.$store.state.actorList.isLoading = false
      })
    },
    deleteAkaGroup () {
      this.$store.state.actorList.isLoading = true
      ky.post('/api/aka/delete', { json: { name: this.cast[0] } }).json().then(() => {
        this.cast = []
        this.$store.dispatch('actorList/filters')
        this.reloadList()
        this.$store.state.actorList.isLoading = false
      })
    },
    addToAkaGroup () {
      this.$store.state.actorList.isLoading = true
      ky.post('/api/aka/add', { json: { actorList: this.cast } }).json().then(data => {
        this.cast = this.cast.filter(e => !e.startsWith('aka:'))
        this.cast.push(data.akas.aka_actor.name)
        this.$store.dispatch('actorList/filters')
        this.reloadList()
        if (data.status !== '') {
          this.$buefy.toast.open({ message: `Warning:  ${data.status}`, type: 'is-warning', duration: 5000 })
        }
        this.$store.state.actorList.isLoading = false
      })
    },
    removeFromAkaGroup () {
      this.$store.state.actorList.isLoading = true
      ky.post('/api/aka/remove', { json: { actorList: this.cast } }).json().then(data => {
        this.cast = this.cast.filter(e => !e.startsWith('aka:'))
        this.cast.push(data.akas.aka_actor.name)
        this.$store.dispatch('actorList/filters')
        this.reloadList()
        if (data.status !== '') {
          this.$buefy.toast.open({ message: `Warning:  ${data.status}`, type: 'is-warning', duration: 5000 })
        }
        this.$store.state.actorList.isLoading = false
      })
    },
    toggle3way (text, idx, list) {
      let tags = []
      switch (list) {
        case 'cast':
          tags = this.cast
          break
        case 'sites':
          tags = this.sites
          break
        case 'attributes':
          tags = this.attributes
          break
      }
      switch (tags[idx].charAt(0)) {
        case '!':
          tags[idx] = this.removeConditionPrefix(tags[idx])
          break
        case '&':
          tags[idx] = '!' + this.removeConditionPrefix(tags[idx])
          break
        default:
          tags[idx] = '&' + text
      }
      this[list] = tags
    },
    toggle2Way (text, idx, list) {
      const tags = list === 'sites' ? this.sites : this.cast
      if (tags[idx].charAt(0) === '!') {
        tags[idx] = this.removeConditionPrefix(tags[idx])
      } else {
        tags[idx] = '!' + text
      }
      this[list] = tags
    },
    removeConditionPrefix (txt) {
      if (txt.charAt(0) === '!' || txt.charAt(0) === '&') {
        return txt.substring(1)
      }
      return txt
    },
    async fetchFilters () {
      this.filteredAttributes = ['Loading attributes']
      ky.get('/api/actor/filters').json().then(data => {
        this.filteredAttributes = data.attributes
      })
    }
  },
  computed: {
    showFace: {
      get () {
        return this.$store.state.actorList.showFace
      },
      set (value) {
        this.$store.commit('actorList/setShowFace', value)
      }
    },
    filters () {
      return this.$store.state.actorList.filterOpts
    },
    sceneTitle () {
      return (this.$store.state.actorList.filters && this.$store.state.actorList.filters.scene_title) || ''
    },
    sceneId () {
      return (this.$store.state.actorList.filters && this.$store.state.actorList.filters.scene_id) || ''
    },
    activeChips () {
      const chips = []
      this.tags.forEach(tag => {
        chips.push({
          key: `genre-${tag}`,
          label: `タグ: ${tag}`,
          clear: () => {
            this.tags = this.tags.filter(t => t !== tag)
          }
        })
      })
      this.cupSizes.forEach(cup => {
        chips.push({
          key: `cup-${cup}`,
          label: `カップ: ${cup === '__UNSET__' ? '未設定' : cup}`,
          clear: () => {
            this.cupSizes = this.cupSizes.filter(c => c !== cup)
          }
        })
      })
      this.sceneTags.forEach(tag => {
        chips.push({
          key: `scene-tag-${tag}`,
          label: `作品タグ: ${tag}`,
          clear: () => {
            this.sceneTags = this.sceneTags.filter(t => t !== tag)
          }
        })
      })
      if (this.sceneTitle) {
        chips.push({
          key: 'scene-title',
          label: `シーン名: ${this.sceneTitle}`,
          clear: () => {
            this.sceneTitleInput = ''
            this.applySceneSearchNow()
          }
        })
      }
      if (this.sceneId) {
        chips.push({
          key: 'scene-id',
          label: `シーンID: ${this.sceneId}`,
          clear: () => {
            this.sceneIdInput = ''
            this.applySceneSearchNow()
          }
        })
      }
      this.lists.forEach(item => {
        chips.push({
          key: `list-${item}`,
          label: item === 'watchlist' ? 'Watchlist' : 'Favourite',
          clear: () => {
            this.lists = this.lists.filter(v => v !== item)
          }
        })
      })
      this.ratingFilterCriteria.forEach(item => {
        if (!this.isRatingFilterEnabled(item.key)) return
        const vals = this.getRatingFilterValues(item.key)
        if (vals.length < 6) {
          chips.push({
            key: `rating-${item.key}`,
            label: `${item.label}: ${this.formatRatingChipText(vals)}`,
            clear: () => { this.setRatingFilterValues(item.key, [0, 1, 2, 3, 4, 5]) }
          })
        }
      })
      this.cast.forEach(tag => {
        chips.push({
          key: `cast-${tag}`,
          label: `Cast: ${tag}`,
          clear: () => { this.cast = this.cast.filter(e => e !== tag) }
        })
      })
      this.sites.forEach(tag => {
        chips.push({
          key: `site-${tag}`,
          label: `Site: ${tag}`,
          clear: () => { this.sites = this.sites.filter(e => e !== tag) }
        })
      })
      this.attributes.forEach(tag => {
        chips.push({
          key: `attr-${tag}`,
          label: `Attr: ${tag}`,
          clear: () => { this.attributes = this.attributes.filter(e => e !== tag) }
        })
      })
      if (this.scenecounts[0] !== 1 || this.scenecounts[1] < 150) {
        chips.push({
          key: 'scenes',
          label: this.scenecounts[0] === 0 && this.scenecounts[1] === 150
            ? 'シーン有無: すべて'
            : (this.scenecounts[0] === 0 && this.scenecounts[1] === 0 ? 'シーン有無: なし' : `作品数 ${this.scenecounts[0]}–${this.scenecounts[1]}`),
          clear: () => { this.scenecounts = [1, 150] }
        })
      }
      if (this.avails[0] > 0 || this.avails[1] < 150) {
        chips.push({
          key: 'avail',
          label: `保有数 ${this.avails[0]}–${this.avails[1]}`,
          clear: () => { this.avails = [0, 150] }
        })
      }
      if (this.ages[0] > 18 || this.ages[1] < 100) {
        chips.push({
          key: 'age',
          label: `年齢 ${this.ages[0]}–${this.ages[1]}`,
          clear: () => { this.ages = [0, 100] }
        })
      }
      if (this.heights[0] > 120 || this.heights[1] < 220) {
        chips.push({
          key: 'height',
          label: `身長 ${this.heights[0]}–${this.heights[1]}`,
          clear: () => { this.heights = [120, 220] }
        })
      }
      if (this.weights[0] > 25 || this.weights[1] < 150) {
        chips.push({
          key: 'weight',
          label: `体重 ${this.weights[0]}–${this.weights[1]}`,
          clear: () => { this.weights = [25, 150] }
        })
      }
      return chips
    },
    activeFilterCount () {
      return this.activeChips.length
    },
    scenePresenceMode () {
      const [min, max] = this.scenecounts
      if (min >= 1 && max === 150) return 'with'
      if (min === 0 && max === 0) return 'without'
      if (min === 0 && max === 150) return 'all'
      return 'custom'
    },
    onlyAvailableScenes: {
      get () {
        return this.avails[0] >= 1
      },
      set (checked) {
        this.avails = checked ? [1, 150] : [0, 150]
      }
    },
    ratingFilterCriteria () {
      const enabled = (this.$store.state.actorList && this.$store.state.actorList.ratingEnabled) || {}
      const customItems = [
        { key: 'rating_face', shortKey: 'face', label: '顔' },
        { key: 'rating_bust', shortKey: 'bust', label: 'バスト' },
        { key: 'rating_style', shortKey: 'style', label: 'スタイル' },
        { key: 'rating_vibe', shortKey: 'vibe', label: '色気' },
        { key: 'rating_erotic', shortKey: 'erotic', label: 'エロさ' },
        { key: 'rating_preference', shortKey: 'preference', label: '推し度' }
      ].filter(item => enabled[item.shortKey] !== false)
      return [
        { key: 'star_rating', label: '女優総合' },
        { key: 'scene_rating', label: 'シーン総合' },
        ...customItems
      ]
    },
    activeRatingFilterCount () {
      return this.ratingFilterCriteria.filter(
        item => this.isRatingFilterEnabled(item.key) && this.getRatingFilterValues(item.key).length < 6
      ).length
    },
    selectedBustTagsCount () {
      return this.tags.filter(t => this.bustGenreOptions.includes(t)).length
    },
    selectedGeneralTagsCount () {
      return this.tags.filter(t => !this.bustGenreOptions.includes(t)).length
    },
    tags: {
      get () {
        return this.$store.state.actorList.filters.tags || []
      },
      set (value) {
        this.$store.state.actorList.filters.tags = value
        this.reloadList(true)
      }
    },
    sceneTags: {
      get () {
        return this.$store.state.actorList.filters.scene_tags || []
      },
      set (value) {
        this.$store.state.actorList.filters.scene_tags = value
        this.reloadList(true)
      }
    },
    cupSizeOptions () {
      const base = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']
      const fromDb = (this.filters && Array.isArray(this.filters.cup_sizes)) ? this.filters.cup_sizes : []
      const merged = [...base]
      fromDb.forEach(c => {
        const val = (c || '').toString().trim().toUpperCase()
        if (val && val !== '__UNSET__' && !merged.includes(val)) {
          merged.push(val)
        }
      })
      merged.push('__UNSET__')
      return merged
    },
    cupSizes: {
      get () {
        return this.$store.state.actorList.filters.cup_sizes || []
      },
      set (value) {
        this.$set(this.$store.state.actorList.filters, 'cup_sizes', value)
        this.reloadList()
      }
    },
    lists: {
      get () {
        return this.$store.state.actorList.filters.lists
      },
      set (value) {
        this.$store.state.actorList.filters.lists = value
        this.reloadList()
      }
    },
    cast: {
      get () {
        return this.$store.state.actorList.filters.cast
      },
      set (value) {
        this.$store.state.actorList.filters.cast = value
        this.reloadList()
      }
    },
    sites: {
      get () {
        return this.$store.state.actorList.filters.sites
      },
      set (value) {
        this.$store.state.actorList.filters.sites = value
        this.reloadList()
      }
    },
    ages: {
      get () {
        return [this.$store.state.actorList.filters.min_age, this.$store.state.actorList.filters.max_age]
      },
      set (value) {
        if (this.$store.state.actorList.filters.min_age !== value[0] || this.$store.state.actorList.filters.max_age !== value[1]) {
          this.$store.state.actorList.filters.min_age = value[0]
          this.$store.state.actorList.filters.max_age = value[1]
          this.reloadList()
        }
      }
    },
    heights: {
      get () {
        return [this.$store.state.actorList.filters.min_height, this.$store.state.actorList.filters.max_height]
      },
      set (value) {
        if (this.$store.state.actorList.filters.min_height !== value[0] || this.$store.state.actorList.filters.max_height !== value[1]) {
          this.$store.state.actorList.filters.min_height = value[0]
          this.$store.state.actorList.filters.max_height = value[1]
          this.reloadList()
        }
      }
    },
    weights: {
      get () {
        return [this.$store.state.actorList.filters.min_weight, this.$store.state.actorList.filters.max_weight]
      },
      set (value) {
        if (this.$store.state.actorList.filters.min_weight !== value[0] || this.$store.state.actorList.filters.max_weight !== value[1]) {
          this.$store.state.actorList.filters.min_weight = value[0]
          this.$store.state.actorList.filters.max_weight = value[1]
          this.reloadList()
        }
      }
    },
    scenecounts: {
      get () {
        return [this.$store.state.actorList.filters.min_count, this.$store.state.actorList.filters.max_count]
      },
      set (value) {
        if (this.$store.state.actorList.filters.min_count !== value[0] || this.$store.state.actorList.filters.max_count !== value[1]) {
          this.$store.state.actorList.filters.min_count = value[0]
          this.$store.state.actorList.filters.max_count = value[1]
          this.reloadList()
        }
      }
    },
    avails: {
      get () {
        return [this.$store.state.actorList.filters.min_avail, this.$store.state.actorList.filters.max_avail]
      },
      set (value) {
        if (this.$store.state.actorList.filters.min_avail !== value[0] || this.$store.state.actorList.filters.max_avail !== value[1]) {
          this.$store.state.actorList.filters.min_avail = value[0]
          this.$store.state.actorList.filters.max_avail = value[1]
          this.reloadList()
        }
      }
    },
    ratings: {
      get () {
        return [this.$store.state.actorList.filters.min_rating, this.$store.state.actorList.filters.max_rating]
      },
      set (value) {
        if (this.$store.state.actorList.filters.min_rating !== value[0] || this.$store.state.actorList.filters.max_rating !== value[1]) {
          this.$store.state.actorList.filters.min_rating = value[0]
          this.$store.state.actorList.filters.max_rating = value[1]
          this.reloadList()
        }
      }
    },
    sceneratings: {
      get () {
        return [this.$store.state.actorList.filters.min_scene_rating, this.$store.state.actorList.filters.max_scene_rating]
      },
      set (value) {
        if (this.$store.state.actorList.filters.min_scene_rating !== value[0] || this.$store.state.actorList.filters.max_scene_rating !== value[1]) {
          this.$store.state.actorList.filters.min_scene_rating = value[0]
          this.$store.state.actorList.filters.max_scene_rating = value[1]
          this.reloadList()
        }
      }
    },
    attributes: {
      get () {
        return this.$store.state.actorList.filters.attributes
      },
      set (value) {
        this.$store.state.actorList.filters.attributes = value
        this.reloadList()
      }
    },
    sort: {
      get () {
        return this.$store.state.actorList.filters.sort
      },
      set (value) {
        this.$store.state.actorList.filters.sort = value
        this.reloadList()
      }
    },
    disableNewAkaGroup () {
      let akaCastCnt = 0
      let actorCnt = 0
      for (let i = 0; i < this.cast.length; i++) {
        if (this.cast[i].startsWith('aka:')) akaCastCnt++
        else actorCnt++
      }
      return !(akaCastCnt === 0 && actorCnt > 1)
    },
    disableDeleteAkaGroup () {
      let akaCastCnt = 0
      let actorCnt = 0
      for (let i = 0; i < this.cast.length; i++) {
        if (this.cast[i].startsWith('aka:')) akaCastCnt++
        else actorCnt++
      }
      return !(akaCastCnt === 1 && actorCnt === 0)
    },
    disableAddToAkaGroup () {
      let akaCastCnt = 0
      let actorCnt = 0
      for (let i = 0; i < this.cast.length; i++) {
        if (this.cast[i].startsWith('aka:')) akaCastCnt++
        else actorCnt++
      }
      return !(akaCastCnt === 1 && actorCnt > 0)
    },
    disableRemoveFromAkaGroup () {
      let akaCastCnt = 0
      let actorCnt = 0
      for (let i = 0; i < this.cast.length; i++) {
        if (this.cast[i].startsWith('aka:')) akaCastCnt++
        else actorCnt++
      }
      return !(akaCastCnt === 1 && actorCnt > 0)
    }
  }
}
</script>

<style lang="less" scoped>
.amz-sidebar-wrap {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.amz-view-mode-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.45rem 0.65rem;
  background: #16202a;
  border: 1px solid #253342;
  border-radius: 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
}

.amz-view-mode-label {
  font-size: 0.74rem;
  font-weight: 700;
  color: #94a3b8;
}

.amz-view-mode-switch {
  display: inline-flex;
  flex: 1;
  background: #0f171e;
  border: 1px solid #2b3b4c;
  border-radius: 6px;
  padding: 2px;
  gap: 2px;
}

.amz-view-mode-btn {
  flex: 1;
  border: none;
  border-radius: 4px;
  padding: 4px 8px;
  background: transparent;
  color: #94a3b8;
  font-size: 0.75rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s ease;
}

.amz-view-mode-btn:hover {
  color: #ffffff;
}

.amz-view-mode-btn.is-active {
  background: #00a8e1;
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 168, 225, 0.35);
}

.amz-filters {
  background: #16202a;
  border: 1px solid #253342;
  border-radius: 10px;
  font-size: 0.78rem;
  color: #e2e8f0;
  overflow: hidden;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
}

.amz-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.55rem 0.7rem;
  background: #1b2836;
  border-bottom: 1px solid #253342;
}

.amz-header-title {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-weight: 700;
  font-size: 0.82rem;
  color: #ffffff;
}

.amz-count-badge {
  background: #00a8e1;
  color: #ffffff;
  font-size: 0.68rem;
  font-weight: 700;
  padding: 0 6px;
  border-radius: 999px;
  line-height: 1.4;
}

.amz-clear-btn {
  background: none;
  border: none;
  padding: 0;
  font-size: 0.72rem;
  color: #38bdf8;
  cursor: pointer;
  font-weight: 600;
}

.amz-clear-btn:hover {
  text-decoration: underline;
  color: #7dd3fc;
}

.amz-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}

.amz-enrich-all-btn {
  background: rgba(0, 168, 225, 0.16);
  border: 1px solid rgba(0, 168, 225, 0.4);
  border-radius: 4px;
  padding: 2px 6px;
  font-size: 0.68rem;
  font-weight: 700;
  color: #7dd3fc;
  cursor: pointer;
}

.amz-enrich-all-btn:hover:not(:disabled) {
  background: #00a8e1;
  color: #ffffff;
}

.amz-active-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  padding: 0.45rem 0.65rem;
  background: #121b24;
  border-bottom: 1px solid #253342;
}

.amz-active-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 2px 7px;
  background: rgba(0, 168, 225, 0.18);
  color: #7dd3fc;
  border: 1px solid rgba(0, 168, 225, 0.4);
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.amz-active-chip:hover {
  background: rgba(0, 168, 225, 0.3);
  color: #ffffff;
}

.amz-chip-x {
  font-weight: 700;
  line-height: 1;
}

.amz-section {
  border-bottom: 1px solid #22303e;
}

.amz-section-last {
  border-bottom: none;
}

.amz-section-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.45rem 0.7rem;
  background: transparent;
  border: none;
  cursor: pointer;
  text-align: left;
  font-size: 0.76rem;
  font-weight: 700;
  color: #f1f5f9;
  transition: background 0.12s ease;
}

.amz-section-head.is-static {
  cursor: default;
  padding-bottom: 0.2rem;
}

.amz-section-head:not(.is-static):hover {
  background: #1d2a38;
}

.amz-section-title {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.amz-inline-val {
  font-size: 0.68rem;
  font-weight: 600;
  color: #38bdf8;
  background: rgba(0, 168, 225, 0.16);
  padding: 0 5px;
  border-radius: 999px;
}

.amz-chevron {
  font-size: 0.75rem;
  color: #8197a4;
}

.amz-section-body {
  padding: 0.25rem 0.7rem 0.55rem;
}

.amz-scene-search-body {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.amz-search-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.amz-search-input {
  width: 100%;
  height: 28px;
  padding: 0 24px 0 8px;
  font-size: 0.76rem;
  color: #f1f5f9;
  background: #0f171e;
  border: 1px solid #2e4052;
  border-radius: 6px;
  outline: none;
  transition: border-color 0.15s ease;
}

.amz-search-input:focus {
  border-color: #00a8e1;
}

.amz-input-clear {
  position: absolute;
  right: 4px;
  width: 18px;
  height: 18px;
  border: none;
  background: transparent;
  color: #94a3b8;
  font-size: 0.95rem;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.amz-input-clear:hover {
  color: #ffffff;
}

.amz-select select {
  font-size: 0.76rem;
  background: #0f171e;
  color: #f1f5f9;
  border-color: #2e4052;
  border-radius: 6px;
}

.amz-select::after {
  border-color: #38bdf8 !important;
}

.amz-check-row {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.22rem 0.3rem;
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.78rem;
  color: #cbd5e1;
  user-select: none;
}

.amz-check-row:hover {
  background: #1d2a38;
  color: #ffffff;
}

.amz-check-row input[type="checkbox"] {
  accent-color: #00a8e1;
  cursor: pointer;
}

.amz-icon-primary {
  color: #00a8e1;
}

.amz-icon-danger {
  color: #f43f5e;
}

.amz-genre-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}

.amz-genre-pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: #233140;
  border: 1px solid #324457;
  color: #cbd5e1;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.14s ease;
}

.amz-genre-pill:hover {
  background: #2d4054;
  color: #ffffff;
}

.amz-genre-pill.is-selected {
  background: #00a8e1;
  border-color: #00a8e1;
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 168, 225, 0.35);
}

.amz-cup-pills {
  gap: 0.25rem;
}

.amz-cup-pill {
  min-width: 1.95rem;
  text-align: center;
  padding: 2px 6px;
}

.amz-seg-row {
  display: flex;
  gap: 2px;
  background: #0f171e;
  border: 1px solid #2b3b4c;
  border-radius: 6px;
  padding: 2px;
}

.amz-seg-btn {
  flex: 1;
  border: none;
  border-radius: 4px;
  padding: 4px 6px;
  background: transparent;
  color: #94a3b8;
  font-size: 0.73rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.14s ease;
}

.amz-seg-btn:hover {
  color: #ffffff;
}

.amz-seg-btn.is-selected {
  background: #00a8e1;
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 168, 225, 0.35);
}

.amz-star-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.18rem 0.35rem;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  cursor: pointer;
  text-align: left;
}

.amz-star-row:hover {
  background: #1d2a38;
}

.amz-star-row.is-selected {
  background: rgba(245, 158, 11, 0.16);
  border-color: rgba(245, 158, 11, 0.45);
  font-weight: 700;
}

.amz-stars {
  font-size: 0.88rem;
  letter-spacing: 1px;
  line-height: 1;
}

.amz-stars .is-filled {
  color: #f59e0b;
}

.amz-stars .is-empty {
  color: #475569;
}

.amz-star-text {
  font-size: 0.74rem;
  color: #cbd5e1;
}

.amz-mini-slider {
  margin-top: 0.25rem;
  padding: 0 0.25rem;
}

.amz-field-label {
  font-size: 0.7rem;
  font-weight: 700;
  color: #94a3b8;
  margin-bottom: 0.15rem;
}

.amz-tag-fields ::v-deep .taginput .taginput-container {
  min-height: 1.75rem;
  padding: 2px 4px;
  font-size: 0.74rem;
  background: #0f171e;
  border-color: #2e4052;
  color: #f1f5f9;
}

.amz-tag-fields ::v-deep .taginput .taginput-container input {
  font-size: 0.74rem;
  height: 1.4rem;
  color: #f1f5f9;
  background: transparent;
}

.amz-tag-fields ::v-deep .taginput .taginput-container input::placeholder {
  color: #64748b;
}

.amz-range-row {
  margin-bottom: 0.45rem;
}

.amz-range-row:last-child {
  margin-bottom: 0;
}

.amz-range-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.72rem;
  font-weight: 600;
  color: #cbd5e1;
  margin-bottom: 0.1rem;
}

.amz-range-val {
  font-size: 0.7rem;
  color: #38bdf8;
  font-variant-numeric: tabular-nums;
}

.tagicon {
  margin-right: -0.2em !important;
}

.amz-rating-group {
  margin-bottom: 0.55rem;
}

.amz-rating-group:last-child {
  margin-bottom: 0;
}

.amz-rating-group.is-disabled .amz-rating-label {
  color: #64748b;
}

.amz-rating-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.24rem;
}

.amz-rating-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.amz-rating-clear-btn {
  background: transparent;
  border: 1px solid #2b3b4c;
  border-radius: 4px;
  color: #94a3b8;
  font-size: 0.64rem;
  font-weight: 600;
  line-height: 1.2;
  padding: 0.1rem 0.35rem;
  cursor: pointer;
  transition: color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
}

.amz-rating-clear-btn:hover:not(:disabled) {
  color: #ffffff;
  border-color: #00a8e1;
}

.amz-rating-clear-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.amz-rating-label {
  font-size: 0.74rem;
  font-weight: 600;
  color: #cbd5e1;
  transition: color 0.15s ease;
}

.amz-rating-row-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}

.amz-rating-switch {
  position: relative;
  width: 28px;
  height: 16px;
  flex-shrink: 0;
  border: none;
  border-radius: 999px;
  background: #334155;
  padding: 0;
  cursor: pointer;
  transition: background 0.15s ease;
}

.amz-rating-switch.is-on {
  background: #00a8e1;
}

.amz-rating-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  transition: transform 0.15s ease;
}

.amz-rating-switch.is-on .amz-rating-switch-knob {
  transform: translateX(12px);
}

.amz-unrated-btn {
  width: 34px;
  height: 26px;
  flex-shrink: 0;
  border-radius: 999px;
  border: 1px solid #2b3b4c;
  background: #0f171e;
  color: #94a3b8;
  font-size: 0.78rem;
  font-weight: 700;
  line-height: 1;
  padding: 0;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
}

.amz-unrated-btn:hover {
  border-color: #475569;
  color: #ffffff;
}

.amz-unrated-btn.is-selected {
  background: #00a8e1;
  border-color: #00a8e1;
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 168, 225, 0.35);
}

.amz-unrated-btn.is-disabled {
  opacity: 0.42;
}

.amz-star-track {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 26px;
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  align-items: center;
  border-radius: 999px;
  border: 1px solid #2b3b4c;
  background: #0f171e;
  user-select: none;
  touch-action: none;
  cursor: pointer;
  overflow: hidden;
}

.amz-star-track.is-disabled {
  opacity: 0.42;
}

.amz-star-range-pill {
  position: absolute;
  top: 1px;
  bottom: 1px;
  border-radius: 999px;
  background: linear-gradient(180deg, rgba(0, 168, 225, 0.34) 0%, rgba(0, 132, 184, 0.24) 100%);
  border: 1px solid #00a8e1;
  box-shadow: 0 0 8px rgba(0, 168, 225, 0.3);
  pointer-events: none;
  transition: left 0.08s ease, width 0.08s ease;
}

.amz-star-range-pill.is-dragging {
  transition: none;
}

.amz-star-step {
  position: relative;
  z-index: 1;
  text-align: center;
  font-size: 0.76rem;
  font-weight: 700;
  line-height: 1;
  color: #64748b;
  white-space: nowrap;
  pointer-events: none;
  transition: color 0.12s ease;
}

.amz-star-step.is-selected {
  color: #ffffff;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
}

.amz-list-icon-row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.amz-list-icon-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid #2b3b4c;
  background: #0f171e;
  color: #94a3b8;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.amz-list-icon-btn:hover {
  border-color: #475569;
  color: #e2e8f0;
}

.amz-list-icon-btn.is-watchlist.is-selected {
  background: rgba(0, 168, 225, 0.18);
  border-color: #00a8e1;
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 168, 225, 0.28);
}

.amz-list-icon-btn.is-watchlist.is-selected .icon {
  color: #38bdf8;
}

.amz-list-icon-btn.is-favourite.is-selected {
  background: rgba(244, 63, 94, 0.18);
  border-color: #f43f5e;
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(244, 63, 94, 0.28);
}

.amz-list-icon-btn.is-favourite.is-selected .icon {
  color: #fb7185;
}
</style>
