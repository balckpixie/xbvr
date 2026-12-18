<template>
  <div class="prime-showcase">
    <!-- 1. ピックアップ -->
    <section v-if="loadingRows.pickup || pickupActors.length > 0" class="prime-row-section">
      <div class="prime-row-header">
        <div class="prime-row-title-wrap">
          <span class="prime-row-badge is-pickup">PICKUP</span>
          <h3 class="prime-row-title">ピックアップ</h3>
          <span class="prime-row-sub">おすすめサジェスト（最大50件）</span>
        </div>
        <div v-if="!loadingRows.pickup" class="prime-row-nav-btns">
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('pickup', -1)" title="前へ">&#9664;</button>
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('pickup', 1)" title="次へ">&#9654;</button>
        </div>
      </div>
      <div v-if="loadingRows.pickup" class="prime-row-loading-viewport">
        <div class="prime-row-track is-loading-track">
          <div v-for="n in skeletonCount" :key="`pickup-skel-${n}`" class="prime-row-card-item prime-skeleton-card" :style="rowCardStyle">
            <div class="prime-skeleton-poster"></div>
            <div class="prime-skeleton-footer">
              <div class="prime-skeleton-line is-title"></div>
              <div class="prime-skeleton-line is-sub"></div>
            </div>
          </div>
        </div>
        <div class="prime-loading-overlay">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
          <span>取得中...</span>
        </div>
      </div>
      <div v-else class="prime-row-viewport">
        <button type="button" class="prime-edge-btn is-left" @click="scrollRow('pickup', -1)" aria-label="Previous">&#10094;</button>
        <div ref="pickupTrack" class="prime-row-track">
          <div v-for="actor in pickupActors" :key="`pickup-${actor.id}`" class="prime-row-card-item" :style="rowCardStyle">
            <ActorCard :actor="actor" :showFace="showFace" :actorList="pickupActors" />
          </div>
        </div>
        <button type="button" class="prime-edge-btn is-right" @click="scrollRow('pickup', 1)" aria-label="Next">&#10095;</button>
      </div>
    </section>

    <!-- 2. 新着 -->
    <section v-if="loadingRows.new || newActors.length > 0" class="prime-row-section">
      <div class="prime-row-header">
        <div class="prime-row-title-wrap">
          <span class="prime-row-badge is-new">NEW</span>
          <h3 class="prime-row-title">新着</h3>
          <span class="prime-row-sub">直近で登録されたActor（最大50件）</span>
        </div>
        <div v-if="!loadingRows.new" class="prime-row-nav-btns">
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('new', -1)" title="前へ">&#9664;</button>
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('new', 1)" title="次へ">&#9654;</button>
        </div>
      </div>
      <div v-if="loadingRows.new" class="prime-row-loading-viewport">
        <div class="prime-row-track is-loading-track">
          <div v-for="n in skeletonCount" :key="`new-skel-${n}`" class="prime-row-card-item prime-skeleton-card" :style="rowCardStyle">
            <div class="prime-skeleton-poster"></div>
            <div class="prime-skeleton-footer">
              <div class="prime-skeleton-line is-title"></div>
              <div class="prime-skeleton-line is-sub"></div>
            </div>
          </div>
        </div>
        <div class="prime-loading-overlay">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
          <span>取得中...</span>
        </div>
      </div>
      <div v-else class="prime-row-viewport">
        <button type="button" class="prime-edge-btn is-left" @click="scrollRow('new', -1)" aria-label="Previous">&#10094;</button>
        <div ref="newTrack" class="prime-row-track">
          <div v-for="actor in newActors" :key="`new-${actor.id}`" class="prime-row-card-item" :style="rowCardStyle">
            <ActorCard :actor="actor" :showFace="showFace" :actorList="newActors" />
          </div>
        </div>
        <button type="button" class="prime-edge-btn is-right" @click="scrollRow('new', 1)" aria-label="Next">&#10095;</button>
      </div>
    </section>

    <!-- 2.5. 新着作品 -->
    <section v-if="loadingRows.new_scene || newSceneActors.length > 0" class="prime-row-section">
      <div class="prime-row-header">
        <div class="prime-row-title-wrap">
          <span class="prime-row-badge is-new-scene">NEW SCENE</span>
          <h3 class="prime-row-title">新着作品</h3>
          <span class="prime-row-sub">直近で作品が登録されたActor（最大50件）</span>
        </div>
        <div v-if="!loadingRows.new_scene" class="prime-row-nav-btns">
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('new_scene', -1)" title="前へ">&#9664;</button>
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('new_scene', 1)" title="次へ">&#9654;</button>
        </div>
      </div>
      <div v-if="loadingRows.new_scene" class="prime-row-loading-viewport">
        <div class="prime-row-track is-loading-track">
          <div v-for="n in skeletonCount" :key="`new-scene-skel-${n}`" class="prime-row-card-item prime-skeleton-card" :style="rowCardStyle">
            <div class="prime-skeleton-poster"></div>
            <div class="prime-skeleton-footer">
              <div class="prime-skeleton-line is-title"></div>
              <div class="prime-skeleton-line is-sub"></div>
            </div>
          </div>
        </div>
        <div class="prime-loading-overlay">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
          <span>取得中...</span>
        </div>
      </div>
      <div v-else class="prime-row-viewport">
        <button type="button" class="prime-edge-btn is-left" @click="scrollRow('new_scene', -1)" aria-label="Previous">&#10094;</button>
        <div ref="newSceneTrack" class="prime-row-track">
          <div v-for="actor in newSceneActors" :key="`new_scene-${actor.id}`" class="prime-row-card-item" :style="rowCardStyle">
            <ActorCard :actor="actor" :showFace="showFace" :actorList="newSceneActors" />
          </div>
        </div>
        <button type="button" class="prime-edge-btn is-right" @click="scrollRow('new_scene', 1)" aria-label="Next">&#10095;</button>
      </div>
    </section>

    <!-- 3. ランキング：総合 -->
    <section v-if="loadingRows.rank_overall || (overallRankingRow && overallRankingRow.actors.length > 0)" class="prime-row-section">
      <div class="prime-row-header">
        <div class="prime-row-title-wrap">
          <span class="prime-row-badge is-ranking">RANKING</span>
          <h3 class="prime-row-title">ランキング：総合</h3>
          <span class="prime-row-sub">総合評価順（最大50件）</span>
        </div>
        <div v-if="!loadingRows.rank_overall" class="prime-row-nav-btns">
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('rank_overall', -1)" title="前へ">&#9664;</button>
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('rank_overall', 1)" title="次へ">&#9654;</button>
        </div>
      </div>
      <div v-if="loadingRows.rank_overall" class="prime-row-loading-viewport">
        <div class="prime-row-track is-loading-track">
          <div v-for="n in skeletonCount" :key="`rank-overall-skel-${n}`" class="prime-row-card-item prime-skeleton-card" :style="rowCardStyle">
            <div class="prime-skeleton-poster"></div>
            <div class="prime-skeleton-footer">
              <div class="prime-skeleton-line is-title"></div>
              <div class="prime-skeleton-line is-sub"></div>
            </div>
          </div>
        </div>
        <div class="prime-loading-overlay">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
          <span>取得中...</span>
        </div>
      </div>
      <div v-else class="prime-row-viewport">
        <button type="button" class="prime-edge-btn is-left" @click="scrollRow('rank_overall', -1)" aria-label="Previous">&#10094;</button>
        <div ref="track-rank_overall" class="prime-row-track">
          <div v-for="(actor, idx) in overallRankingRow.actors" :key="`rank_overall-${actor.id}`" class="prime-row-card-item" :style="rowCardStyle">
            <div class="prime-rank-num" :class="{ 'is-top3': idx < 3 }">{{ idx + 1 }}</div>
            <ActorCard :actor="actor" :showFace="showFace" :actorList="overallRankingRow.actors" />
          </div>
        </div>
        <button type="button" class="prime-edge-btn is-right" @click="scrollRow('rank_overall', 1)" aria-label="Next">&#10095;</button>
      </div>
    </section>

    <!-- 3. ランキング：詳細 (顔 / バスト / スタイル / 色気 / エロさ / 推し度 切替) -->
    <section v-if="isActiveDetailRankLoading || (activeDetailRankingRow && activeDetailRankingRow.actors.length > 0)" class="prime-row-section">
      <div class="prime-row-header">
        <div class="prime-row-title-wrap">
          <span class="prime-row-badge is-ranking">RANKING</span>
          <h3 class="prime-row-title">ランキング：詳細</h3>
          <div v-if="visibleDetailRankTabs.length > 0" class="prime-detail-tabs">
            <button
              v-for="tab in visibleDetailRankTabs"
              :key="tab.key"
              type="button"
              class="prime-detail-tab-btn"
              :class="{ 'is-active': activeDetailRankKey === tab.key }"
              @click="selectDetailRank(tab.key)"
            >
              {{ tab.label }}
            </button>
          </div>
          <span class="prime-row-sub">{{ activeDetailRankingRow.sub }}（最大50件）</span>
        </div>
        <div v-if="!isActiveDetailRankLoading" class="prime-row-nav-btns">
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('rank_detail', -1)" title="前へ">&#9664;</button>
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('rank_detail', 1)" title="次へ">&#9654;</button>
        </div>
      </div>
      <div v-if="isActiveDetailRankLoading" class="prime-row-loading-viewport">
        <div class="prime-row-track is-loading-track">
          <div v-for="n in skeletonCount" :key="`rank-detail-skel-${n}`" class="prime-row-card-item prime-skeleton-card" :style="rowCardStyle">
            <div class="prime-skeleton-poster"></div>
            <div class="prime-skeleton-footer">
              <div class="prime-skeleton-line is-title"></div>
              <div class="prime-skeleton-line is-sub"></div>
            </div>
          </div>
        </div>
        <div class="prime-loading-overlay">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
          <span>取得中...</span>
        </div>
      </div>
      <div v-else class="prime-row-viewport">
        <button type="button" class="prime-edge-btn is-left" @click="scrollRow('rank_detail', -1)" aria-label="Previous">&#10094;</button>
        <div ref="track-rank_detail" class="prime-row-track">
          <div v-for="(actor, idx) in activeDetailRankingRow.actors" :key="`${activeDetailRankKey}-${actor.id}`" class="prime-row-card-item" :style="rowCardStyle">
            <div class="prime-rank-num" :class="{ 'is-top3': idx < 3 }">{{ idx + 1 }}</div>
            <ActorCard :actor="actor" :showFace="showFace" :actorList="activeDetailRankingRow.actors" />
          </div>
        </div>
        <button type="button" class="prime-edge-btn is-right" @click="scrollRow('rank_detail', 1)" aria-label="Next">&#10095;</button>
      </div>
    </section>

    <!-- 4. ランキング：シーン総合 -->
    <section v-if="loadingRows.rank_scene || (sceneRankingRow && sceneRankingRow.actors.length > 0)" class="prime-row-section">
      <div class="prime-row-header">
        <div class="prime-row-title-wrap">
          <span class="prime-row-badge is-ranking">RANKING</span>
          <h3 class="prime-row-title">ランキング：シーン総合</h3>
          <span class="prime-row-sub">シーン総合点の平均値順（最大50件）</span>
        </div>
        <div v-if="!loadingRows.rank_scene" class="prime-row-nav-btns">
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('rank_scene', -1)" title="前へ">&#9664;</button>
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('rank_scene', 1)" title="次へ">&#9654;</button>
        </div>
      </div>
      <div v-if="loadingRows.rank_scene" class="prime-row-loading-viewport">
        <div class="prime-row-track is-loading-track">
          <div v-for="n in skeletonCount" :key="`rank-scene-skel-${n}`" class="prime-row-card-item prime-skeleton-card" :style="rowCardStyle">
            <div class="prime-skeleton-poster"></div>
            <div class="prime-skeleton-footer">
              <div class="prime-skeleton-line is-title"></div>
              <div class="prime-skeleton-line is-sub"></div>
            </div>
          </div>
        </div>
        <div class="prime-loading-overlay">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
          <span>取得中...</span>
        </div>
      </div>
      <div v-else class="prime-row-viewport">
        <button type="button" class="prime-edge-btn is-left" @click="scrollRow('rank_scene', -1)" aria-label="Previous">&#10094;</button>
        <div ref="track-rank_scene" class="prime-row-track">
          <div v-for="(actor, idx) in sceneRankingRow.actors" :key="`rank_scene-${actor.id}`" class="prime-row-card-item" :style="rowCardStyle">
            <div class="prime-rank-num" :class="{ 'is-top3': idx < 3 }">{{ idx + 1 }}</div>
            <ActorCard :actor="actor" :showFace="showFace" :actorList="sceneRankingRow.actors" />
          </div>
        </div>
        <button type="button" class="prime-edge-btn is-right" @click="scrollRow('rank_scene', 1)" aria-label="Next">&#10095;</button>
      </div>
    </section>

    <!-- 3. 最近チェック -->
    <section v-if="visibleRecentActors.length > 0" class="prime-row-section">
      <div class="prime-row-header">
        <div class="prime-row-title-wrap">
          <span class="prime-row-badge is-recent">HISTORY</span>
          <h3 class="prime-row-title">最近チェック</h3>
          <span class="prime-row-sub">チェックしたActor（最大50件）</span>
        </div>
        <div class="prime-row-nav-btns">
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('recent', -1)" title="前へ">&#9664;</button>
          <button type="button" class="prime-row-arrow-sm" @click="scrollRow('recent', 1)" title="次へ">&#9654;</button>
        </div>
      </div>
      <div class="prime-row-viewport">
        <button type="button" class="prime-edge-btn is-left" @click="scrollRow('recent', -1)" aria-label="Previous">&#10094;</button>
        <div ref="recentTrack" class="prime-row-track">
          <div v-for="actor in visibleRecentActors" :key="`recent-${actor.id}`" class="prime-row-card-item" :style="rowCardStyle">
            <ActorCard :actor="actor" :showFace="showFace" :actorList="visibleRecentActors" />
          </div>
        </div>
        <button type="button" class="prime-edge-btn is-right" @click="scrollRow('recent', 1)" aria-label="Next">&#10095;</button>
      </div>
    </section>
  </div>
</template>

<script>
import ky from 'ky'
import ActorCard from './ActorCard'

const RECENT_STORAGE_KEY = 'xbvr_recent_collection_actors'

const RANKING_DEFS = [
  { key: 'rank_overall', sort: 'rating_desc', field: 'star_rating', title: 'ランキング：総合', sub: '総合評価順' },
  { key: 'rank_face', sort: 'rating_face_desc', field: 'rating_face', title: 'ランキング：顔', sub: '顔評価順' },
  { key: 'rank_bust', sort: 'rating_bust_desc', field: 'rating_bust', title: 'ランキング：バスト', sub: 'バスト評価順' },
  { key: 'rank_style', sort: 'rating_style_desc', field: 'rating_style', title: 'ランキング：スタイル', sub: 'スタイル評価順' },
  { key: 'rank_vibe', sort: 'rating_vibe_desc', field: 'rating_vibe', title: 'ランキング：色気', sub: '色気評価順' },
  { key: 'rank_erotic', sort: 'rating_erotic_desc', field: 'rating_erotic', title: 'ランキング：エロさ', sub: 'エロさ評価順' },
  { key: 'rank_preference', sort: 'rating_preference_desc', field: 'rating_preference', title: 'ランキング：推し度', sub: '推し度評価順' },
  { key: 'rank_scene', sort: 'scene_rating_desc', field: 'scene_rating_average', title: 'ランキング：シーン総合', sub: 'シーン総合点の平均値順' }
]

export default {
  name: 'PrimeShowcaseRows',
  components: { ActorCard },
  props: {
    showFace: {
      type: Boolean,
      default: true
    }
  },
  data () {
    const initialLoading = { pickup: true, new: true, new_scene: true }
    RANKING_DEFS.forEach(def => { initialLoading[def.key] = true })
    return {
      pickupActors: [],
      newActors: [],
      newSceneActors: [],
      rankingRows: RANKING_DEFS.map(def => ({ ...def, actors: [] })),
      recentActors: [],
      loadingRows: initialLoading,
      showcaseRequestId: 0,
      skeletonCount: 8,
      activeDetailRankKey: 'rank_face',
      detailRankTabs: [
        { key: 'rank_face', shortKey: 'face', label: '顔' },
        { key: 'rank_bust', shortKey: 'bust', label: 'バスト' },
        { key: 'rank_style', shortKey: 'style', label: 'スタイル' },
        { key: 'rank_vibe', shortKey: 'vibe', label: '色気' },
        { key: 'rank_erotic', shortKey: 'erotic', label: 'エロさ' },
        { key: 'rank_preference', shortKey: 'preference', label: '推し度' }
      ]
    }
  },
  computed: {
    visibleDetailRankTabs () {
      const enabled = (this.$store.state.actorList && this.$store.state.actorList.ratingEnabled) || {}
      return this.detailRankTabs.filter(tab => enabled[tab.shortKey] !== false)
    },
    cardSize () {
      return this.$store.state.actorList.filters.cardSize || '3'
    },
    rowCardStyle () {
      const widthMap = { '1': '135px', '2': '170px', '3': '210px', '4': '260px' }
      const w = widthMap[this.cardSize] || '210px'
      return { flex: `0 0 ${w}`, width: w }
    },
    selectedTags () {
      return this.$store.state.actorList.filters.tags || []
    },
    overallRankingRow () {
      return this.rankingRows.find(r => r.key === 'rank_overall') || null
    },
    activeDetailRankingRow () {
      return this.rankingRows.find(r => r.key === this.activeDetailRankKey) || null
    },
    sceneRankingRow () {
      return this.rankingRows.find(r => r.key === 'rank_scene') || null
    },
    isActiveDetailRankLoading () {
      return Boolean(this.loadingRows[this.activeDetailRankKey])
    },
    visibleRecentActors () {
      if (!this.selectedTags.length) return this.recentActors
      const bustTypeTags = ['爆乳', '美乳', 'やわ乳', '乳首', '美乳輪']
      return this.recentActors.filter(actor => {
        if (!actor) return false
        let parsed = []
        if (actor.genre_tags) {
          try {
            const p = typeof actor.genre_tags === 'string' ? JSON.parse(actor.genre_tags) : actor.genre_tags
            if (Array.isArray(p)) parsed = p
          } catch (e) {
            parsed = []
          }
        }
        return this.selectedTags.every(t => {
          if (t === '__UNSET_BUST__') {
            return !bustTypeTags.some(bt => parsed.includes(bt))
          }
          return parsed.includes(t)
        })
      })
    }
  },
  watch: {
    visibleDetailRankTabs: {
      immediate: true,
      handler (tabs) {
        if (tabs && tabs.length > 0 && !tabs.some(t => t.key === this.activeDetailRankKey)) {
          this.activeDetailRankKey = tabs[0].key
        }
      }
    },
    selectedTags: {
      deep: true,
      handler () {
        this.loadShowcaseRows()
      }
    }
  },
  mounted () {
    this.loadShowcaseRows()
    this.loadRecentActors()
    window.addEventListener('xbvr-recent-actors-updated', this.loadRecentActors)
    window.addEventListener('xbvr-actor-updated', this.onActorUpdated)
  },
  beforeDestroy () {
    window.removeEventListener('xbvr-recent-actors-updated', this.loadRecentActors)
    window.removeEventListener('xbvr-actor-updated', this.onActorUpdated)
  },
  methods: {
    selectDetailRank (key) {
      this.activeDetailRankKey = key
      this.$nextTick(() => {
        const el = this.$refs['track-rank_detail']
        const track = Array.isArray(el) ? el[0] : el
        if (track) track.scrollLeft = 0
      })
    },
    baseQuery (overrides) {
      return Object.assign({
        dlState: 'available',
        lists: [],
        cast: [],
        sites: [],
        tags: this.selectedTags,
        attributes: [],
        jumpTo: '',
        min_age: 0,
        max_age: 100,
        min_height: 120,
        max_height: 220,
        min_weight: 25,
        max_weight: 150,
        min_count: 0,
        max_count: 150,
        min_avail: 0,
        max_avail: 150,
        min_rating: 0,
        max_rating: 5,
        min_scene_rating: 0,
        max_scene_rating: 5,
        offset: 0,
        limit: 50
      }, overrides)
    },
    async loadShowcaseRows () {
      const reqId = ++this.showcaseRequestId
      this.$set(this.loadingRows, 'pickup', true)
      this.$set(this.loadingRows, 'new', true)
      this.$set(this.loadingRows, 'new_scene', true)
      RANKING_DEFS.forEach(def => {
        this.$set(this.loadingRows, def.key, true)
      })

      const fetchRow = async (key, queryParams, onSuccess) => {
        try {
          const res = await ky.post('/api/actor/list', {
            json: this.baseQuery(queryParams)
          }).json()
          if (reqId !== this.showcaseRequestId) return
          const actors = (res && Array.isArray(res.actors)) ? res.actors.slice(0, 50) : []
          onSuccess(actors)
        } catch (e) {
          if (reqId !== this.showcaseRequestId) return
          onSuccess([])
        } finally {
          if (reqId === this.showcaseRequestId) {
            this.$set(this.loadingRows, key, false)
          }
        }
      }

      const promises = [
        fetchRow('pickup', { sort: 'random', min_avail: 1, limit: 50 }, (actors) => {
          this.pickupActors = actors
        }),
        fetchRow('new', { sort: 'added_desc', limit: 50 }, (actors) => {
          this.newActors = actors
        }),
        fetchRow('new_scene', { sort: 'scene_added_desc', min_count: 1, limit: 50 }, (actors) => {
          this.newSceneActors = actors
        }),
        ...RANKING_DEFS.map((def, idx) =>
          fetchRow(def.key, { sort: def.sort, limit: 50 }, (actors) => {
            this.$set(this.rankingRows, idx, { ...def, actors })
          })
        )
      ]

      await Promise.all(promises)
    },
    loadRecentActors () {
      try {
        const raw = localStorage.getItem(RECENT_STORAGE_KEY)
        if (!raw) {
          this.recentActors = []
          return
        }
        const parsed = JSON.parse(raw)
        this.recentActors = Array.isArray(parsed) ? parsed.slice(0, 50) : []
      } catch (e) {
        this.recentActors = []
      }
    },
    onActorUpdated (e) {
      const updated = e && e.detail
      if (!updated || !updated.id) return
      const mergeActor = (a) => (a && a.id === updated.id ? Object.assign({}, a, updated) : a)

      this.pickupActors = this.pickupActors.map(mergeActor)
      this.newActors = this.newActors.map(mergeActor)
      this.newSceneActors = this.newSceneActors.map(mergeActor)
      this.rankingRows = this.rankingRows.map(row => ({
        ...row,
        actors: Array.isArray(row.actors) ? row.actors.map(mergeActor) : []
      }))
      this.recentActors = this.recentActors.map(mergeActor)

      try {
        const raw = localStorage.getItem(RECENT_STORAGE_KEY)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed)) {
            const next = parsed.map(mergeActor)
            localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next))
          }
        }
      } catch (err) {
        // ignore storage quota errors
      }
    },
    scrollRow (key, dir) {
      let el = null
      if (key === 'pickup') {
        el = this.$refs.pickupTrack
      } else if (key === 'new') {
        el = this.$refs.newTrack
      } else if (key === 'new_scene') {
        el = this.$refs.newSceneTrack
      } else if (key === 'recent') {
        el = this.$refs.recentTrack
      } else {
        const refVal = this.$refs[`track-${key}`]
        el = Array.isArray(refVal) ? refVal[0] : refVal
      }
      if (!el) return
      const step = Math.max(300, Math.floor(el.clientWidth * 0.85))
      el.scrollBy({
        left: dir * step,
        behavior: 'smooth'
      })
    }
  }
}
</script>

<style scoped>
.prime-showcase {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  margin-bottom: 1.35rem;
}

.prime-row-section {
  position: relative;
}

.prime-row-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.45rem;
  padding: 0 0.15rem;
}

.prime-row-title-wrap {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.prime-row-badge {
  font-size: 0.64rem;
  font-weight: 800;
  letter-spacing: 0.04em;
  padding: 2px 7px;
  border-radius: 4px;
  color: #ffffff;
}

.prime-row-badge.is-pickup {
  background: #00a8e1;
}

.prime-row-badge.is-new {
  background: #10b981;
}

.prime-row-badge.is-new-scene {
  background: #8b5cf6;
}

.prime-row-badge.is-ranking {
  background: #d97706;
}

.prime-row-badge.is-recent {
  background: #475569;
}

.prime-row-title {
  font-size: 1rem;
  font-weight: 700;
  color: #ffffff;
  margin: 0;
}

.prime-row-sub {
  font-size: 0.72rem;
  color: #8197a4;
}

.prime-detail-tabs {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 2px;
  background: #16202a;
  border: 1px solid #2b3b4c;
  border-radius: 6px;
}

.prime-detail-tab-btn {
  border: none;
  border-radius: 4px;
  padding: 2px 10px;
  background: transparent;
  color: #94a3b8;
  font-size: 0.74rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.14s ease;
}

.prime-detail-tab-btn:hover {
  color: #ffffff;
}

.prime-detail-tab-btn.is-active {
  background: #00a8e1;
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 168, 225, 0.35);
}

.prime-row-nav-btns {
  display: flex;
  gap: 0.3rem;
}

.prime-row-arrow-sm {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid #2b3b4c;
  background: #16202a;
  color: #cbd5e1;
  font-size: 0.7rem;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
}

.prime-row-arrow-sm:hover {
  background: #00a8e1;
  border-color: #00a8e1;
  color: #ffffff;
}

.prime-row-viewport {
  position: relative;
}

.prime-row-track {
  display: flex;
  gap: 0.75rem;
  overflow-x: auto;
  scroll-behavior: smooth;
  padding: 0.35rem 0.15rem 0.55rem;
  scrollbar-width: none;
}

.prime-row-track::-webkit-scrollbar {
  display: none;
}

.prime-row-card-item {
  position: relative;
  flex: 0 0 210px;
  width: 210px;
}

.prime-rank-num {
  position: absolute;
  top: -4px;
  left: -4px;
  z-index: 12;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  border-radius: 6px;
  background: rgba(15, 23, 30, 0.9);
  border: 1px solid #475569;
  color: #e2e8f0;
  font-size: 0.74rem;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5);
}

.prime-rank-num.is-top3 {
  background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%);
  border-color: #fbbf24;
  color: #111827;
}

.prime-edge-btn {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 15;
  width: 34px;
  height: 68px;
  border: none;
  border-radius: 6px;
  background: rgba(15, 23, 30, 0.78);
  color: #ffffff;
  font-size: 1.15rem;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.18s ease, background 0.15s ease;
}

.prime-row-viewport:hover .prime-edge-btn {
  opacity: 1;
}

.prime-edge-btn:hover {
  background: rgba(0, 168, 225, 0.9);
}

.prime-edge-btn.is-left {
  left: 4px;
}

.prime-edge-btn.is-right {
  right: 4px;
}

.prime-row-loading-viewport {
  position: relative;
  overflow: hidden;
}

.is-loading-track {
  overflow: hidden;
  pointer-events: none;
}

.prime-skeleton-card {
  border-radius: 8px;
  overflow: hidden;
  background: #16202a;
  border: 1px solid #22303e;
}

.prime-skeleton-poster {
  width: 100%;
  aspect-ratio: 3 / 4;
  background: linear-gradient(90deg, #16202a 25%, #1e2c3a 50%, #16202a 75%);
  background-size: 200% 100%;
  animation: prime-skeleton-shimmer 1.4s ease-in-out infinite;
}

.prime-skeleton-footer {
  padding: 0.55rem 0.6rem;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.prime-skeleton-line {
  height: 12px;
  border-radius: 4px;
  background: #1f2d3b;
}

.prime-skeleton-line.is-title {
  width: 72%;
}

.prime-skeleton-line.is-sub {
  width: 45%;
  height: 10px;
}

.prime-loading-overlay {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.45rem 0.95rem;
  border-radius: 999px;
  background: rgba(15, 23, 30, 0.88);
  border: 1px solid #2b3b4c;
  color: #e2e8f0;
  font-size: 0.82rem;
  font-weight: 700;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
  z-index: 5;
}

@keyframes prime-skeleton-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}
</style>
