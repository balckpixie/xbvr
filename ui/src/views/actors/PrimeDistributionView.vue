<template>
  <div class="dist-root">
    <!-- ヘッダ & サマリーKPI -->
    <div class="dist-top-bar">
      <div class="dist-kpi-grid">
        <div class="dist-kpi-card">
          <div class="dist-kpi-label">対象女優数</div>
          <div class="dist-kpi-value">
            {{ distribution.total.toLocaleString() }}
            <span class="dist-kpi-unit">名</span>
          </div>
          <div class="dist-kpi-sub">現在の絞り込み条件を反映</div>
        </div>

        <div class="dist-kpi-card">
          <div class="dist-kpi-label">女優総合 評価済み</div>
          <div class="dist-kpi-value">
            {{ overallRatedCount.toLocaleString() }}
            <span class="dist-kpi-unit">名</span>
            <span class="dist-kpi-pct">({{ overallRatedPct }}%)</span>
          </div>
          <div class="dist-kpi-sub">
            平均 <span class="dist-star-gold">★ {{ overallAvgDisplay }}</span>
          </div>
        </div>

        <div class="dist-kpi-card">
          <div class="dist-kpi-label">バストカップ 設定済み</div>
          <div class="dist-kpi-value">
            {{ distribution.cup_set_count.toLocaleString() }}
            <span class="dist-kpi-unit">名</span>
            <span class="dist-kpi-pct">({{ cupSetPct }}%)</span>
          </div>
          <div class="dist-kpi-sub">
            最多: <strong class="dist-cup-highlight">{{ topCupLabel }}</strong>
          </div>
        </div>
      </div>

      <div class="dist-controls">
        <label class="dist-toggle-label" title="未評価（★なし）やカップ未設定の女優もグラフに含めて表示します">
          <input type="checkbox" v-model="showUnrated" class="dist-toggle-checkbox" />
          <span>未評価・未設定も表示</span>
        </label>
        <button
          type="button"
          class="dist-refresh-btn"
          :disabled="loading"
          @click="fetchDistribution"
          title="最新の集計を再読込"
        >
          <b-icon pack="mdi" :icon="loading ? 'loading' : 'refresh'" :custom-class="loading ? 'mdi-spin' : ''" size="is-small" />
          <span>再読込</span>
        </button>
      </div>
    </div>

    <!-- 読み込み中 -->
    <div v-if="loading && !hasLoadedOnce" class="dist-loading-box">
      <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-medium" />
      <span>データ分布を集計中...</span>
    </div>

    <template v-else>
      <!-- 上段2カラム: 左=項目別構成比サマリー / 右=バストカップ円グラフ -->
      <section class="dist-section">
        <div class="dist-overview-grid">
          <!-- 左: 評価項目別 構成比サマリー (100% 積み上げ横棒グラフ) -->
          <div class="dist-compare-card">
            <div class="dist-card-header-row">
              <div class="dist-section-title-wrap">
                <span class="dist-badge is-rating">RATINGS</span>
                <h3 class="dist-card-title">項目別 構成比サマリー</h3>
              </div>
              <div class="dist-legend">
                <span v-for="star in [5, 4, 3, 2, 1]" :key="`leg-${star}`" class="dist-legend-item">
                  <span class="dist-legend-dot" :class="`is-star-${star}`"></span>
                  <span>★{{ star }}</span>
                </span>
                <span v-if="showUnrated" class="dist-legend-item">
                  <span class="dist-legend-dot is-star-0"></span>
                  <span>未</span>
                </span>
              </div>
            </div>

            <div class="dist-stacked-list">
              <div
                v-for="item in visibleRatingItems"
                :key="`stack-${item.key}`"
                class="dist-stacked-row"
              >
                <div class="dist-stacked-label">
                  <span class="dist-stacked-name">{{ item.label }}</span>
                  <span class="dist-stacked-avg" v-if="item.rated_count > 0">★{{ item.avg.toFixed(2) }}</span>
                  <span class="dist-stacked-avg is-empty" v-else>-</span>
                </div>
                <div class="dist-stacked-bar">
                  <button
                    v-for="star in getNonZeroDisplayStars(item)"
                    :key="`seg-${item.key}-${star}`"
                    type="button"
                    class="dist-stacked-seg"
                    :class="[
                      `is-star-${star}`,
                      { 'is-selected': isRatingSelected(item.key, star) }
                    ]"
                    :style="{ width: getStackedSegmentPct(item, star) + '%' }"
                    :title="`${item.label} ${star === 0 ? '未評価' : '★' + star}: ${item.buckets[star]}名 (${getStackedSegmentPct(item, star).toFixed(1)}%)`"
                    @click="selectRatingBucket(item, star)"
                  >
                    <span v-if="getStackedSegmentPct(item, star) >= 9" class="dist-stacked-seg-text">
                      {{ item.buckets[star] }}
                    </span>
                  </button>
                  <div v-if="getRatingTotalForDisplay(item) === 0" class="dist-stacked-empty">データなし</div>
                </div>
                <div class="dist-stacked-count">{{ item.rated_count }}名</div>
              </div>
            </div>
          </div>

          <!-- 右: バストカップ分布 (円グラフ + 凡例) -->
          <div class="dist-cup-card">
            <div class="dist-card-header-row">
              <div class="dist-section-title-wrap">
                <span class="dist-badge is-cup">CUP SIZE</span>
                <h3 class="dist-card-title">バストカップ分布</h3>
              </div>
              <div class="dist-cup-summary-text">
                設定済み {{ distribution.cup_set_count }}名 / 未設定 {{ distribution.cup_unset_count }}名
              </div>
            </div>

            <div v-if="cupPieSlices.length === 0" class="dist-empty-msg">
              表示対象のカップデータがありません
            </div>
            <div v-else class="dist-pie-layout">
              <div class="dist-pie-svg-wrap">
                <svg viewBox="0 0 200 200" class="dist-pie-svg" role="img" aria-label="バストカップ分布円グラフ">
                  <g v-for="slice in cupPieSlices" :key="`pie-${slice.cup}`">
                    <circle
                      v-if="slice.isFullCircle"
                      cx="100"
                      cy="100"
                      r="70"
                      fill="none"
                      :stroke="slice.color"
                      stroke-width="34"
                      class="dist-pie-slice"
                      :class="{
                        'is-selected': isCupSelected(slice.cup),
                        'is-hovered': hoveredCup === slice.cup
                      }"
                      @mouseenter="hoveredCup = slice.cup"
                      @mouseleave="hoveredCup = null"
                      @click="selectCupBucket(slice)"
                    >
                      <title>{{ slice.label }}: {{ slice.count }}名 ({{ slice.pct }}%)</title>
                    </circle>
                    <path
                      v-else
                      :d="slice.path"
                      :fill="slice.color"
                      class="dist-pie-slice"
                      :class="{
                        'is-selected': isCupSelected(slice.cup),
                        'is-hovered': hoveredCup === slice.cup
                      }"
                      :transform="getCupSliceTransform(slice)"
                      @mouseenter="hoveredCup = slice.cup"
                      @mouseleave="hoveredCup = null"
                      @click="selectCupBucket(slice)"
                    >
                      <title>{{ slice.label }}: {{ slice.count }}名 ({{ slice.pct }}%)</title>
                    </path>
                  </g>
                </svg>
                <div class="dist-pie-center">
                  <template v-if="activeCupPieInfo">
                    <div class="dist-pie-center-label">{{ activeCupPieInfo.shortLabel }}</div>
                    <div class="dist-pie-center-count">{{ activeCupPieInfo.count }}<span>名</span></div>
                    <div class="dist-pie-center-pct">{{ activeCupPieInfo.pct }}%</div>
                  </template>
                  <template v-else>
                    <div class="dist-pie-center-sub">{{ showUnrated ? '合計' : '設定済' }}</div>
                    <div class="dist-pie-center-count">{{ cupPieTotal }}<span>名</span></div>
                    <div class="dist-pie-center-pct">{{ visibleCupItems.length }}区分</div>
                  </template>
                </div>
              </div>

              <div class="dist-pie-legend">
                <button
                  v-for="slice in cupPieSlices"
                  :key="`pie-leg-${slice.cup}`"
                  type="button"
                  class="dist-pie-legend-item"
                  :class="{
                    'is-selected': isCupSelected(slice.cup),
                    'is-hovered': hoveredCup === slice.cup
                  }"
                  @mouseenter="hoveredCup = slice.cup"
                  @mouseleave="hoveredCup = null"
                  @click="selectCupBucket(slice)"
                >
                  <span class="dist-pie-legend-dot" :style="{ backgroundColor: slice.color }"></span>
                  <span class="dist-pie-legend-cup">{{ slice.shortLabel }}</span>
                  <span class="dist-pie-legend-count">{{ slice.count }}名</span>
                  <span class="dist-pie-legend-pct">{{ slice.pct }}%</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 中段: 個別評価分布（女優総合〜推し度）展開/折りたたみ -->
      <section class="dist-section">
        <button
          type="button"
          class="dist-accordion-bar"
          :class="{ 'is-open': showDetailRatings }"
          @click="showDetailRatings = !showDetailRatings"
        >
          <div class="dist-accordion-left">
            <b-icon pack="mdi" :icon="showDetailRatings ? 'chevron-down' : 'chevron-right'" size="is-small" />
            <span class="dist-badge is-rating">DETAILS</span>
            <span class="dist-accordion-title">個別評価の詳細分布（女優総合〜推し度）</span>
            <span class="dist-accordion-count">{{ visibleRatingItems.length }}項目</span>
          </div>
          <span class="dist-accordion-state">
            {{ showDetailRatings ? '折りたたむ' : '展開して表示' }}
          </span>
        </button>

        <div v-if="showDetailRatings" class="dist-rating-grid">
          <div
            v-for="item in visibleRatingItems"
            :key="`card-${item.key}`"
            class="dist-rating-card"
            :class="{ 'has-active': selection && selection.type === 'rating' && selection.key === item.key }"
          >
            <div class="dist-rating-card-head">
              <div class="dist-rating-card-title">{{ item.label }}</div>
              <div class="dist-rating-card-meta">
                <span v-if="item.rated_count > 0" class="dist-avg-pill">★ {{ item.avg.toFixed(2) }}</span>
                <span class="dist-rated-pill">{{ item.rated_count }} / {{ distribution.total }}名</span>
              </div>
            </div>

            <div class="dist-bar-rows">
              <button
                v-for="star in displayStars"
                :key="`row-${item.key}-${star}`"
                type="button"
                class="dist-bar-row"
                :class="{
                  'is-selected': isRatingSelected(item.key, star),
                  'is-zero': item.buckets[star] === 0
                }"
                :disabled="item.buckets[star] === 0"
                @click="selectRatingBucket(item, star)"
              >
                <span class="dist-bar-star" :class="`is-star-${star}`">
                  {{ star === 0 ? '未評価' : `★${star}` }}
                </span>
                <span class="dist-bar-track">
                  <span
                    class="dist-bar-fill"
                    :class="`is-star-${star}`"
                    :style="{ width: getRatingBarWidthPct(item, star) + '%' }"
                  ></span>
                </span>
                <span class="dist-bar-num">{{ item.buckets[star] }}</span>
                <span class="dist-bar-pct">{{ getRatingSharePct(item, star) }}%</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- 下段: 選択バケットの該当女優ドリルダウン -->
      <section ref="drilldownSection" class="dist-section dist-drilldown-section">
        <div v-if="!selection" class="dist-drilldown-placeholder">
          <b-icon pack="mdi" icon="cursor-default-click-outline" size="is-medium" />
          <div class="dist-placeholder-text">
            上のグラフから<strong>評価★のバー</strong>または<strong>バストカップ円グラフのスライス／凡例</strong>をクリックすると、該当する女優一覧をここに表示します。
          </div>
        </div>

        <div v-else class="dist-drilldown-panel">
          <div class="dist-drilldown-header">
            <div class="dist-drilldown-title-group">
              <span class="dist-drilldown-chip" :class="selection.type === 'cup' ? 'is-cup' : 'is-rating'">
                {{ selection.title }}
              </span>
              <span class="dist-drilldown-count">
                <template v-if="drilldownLoading && drilldownActors.length === 0">読み込み中...</template>
                <template v-else>{{ drilldownActors.length }} / {{ drilldownTotal }} 名表示中</template>
              </span>
            </div>

            <div class="dist-drilldown-actions">
              <div class="dist-sort-wrap">
                <span class="dist-sort-label">並び順</span>
                <select v-model="drilldownSort" class="dist-sort-select" @change="loadDrilldownActors(true)">
                  <option value="rating_desc">総合評価が高い順</option>
                  <option value="scene_rating_desc">作品平均評価が高い順</option>
                  <option value="scene_available_desc">保有作品数が多い順</option>
                  <option value="furigana_asc">フリガナ昇順</option>
                  <option value="added_desc">登録が新しい順</option>
                </select>
              </div>

              <button
                type="button"
                class="dist-apply-results-btn"
                @click="openInResultsTab"
                title="この条件を左サイドバーの絞り込みに反映して検索結果タブを開きます"
              >
                <b-icon pack="mdi" icon="filter-check-outline" size="is-small" />
                <span>検索結果タブで開く</span>
              </button>

              <button
                type="button"
                class="dist-close-btn"
                @click="clearSelection"
                title="選択を解除"
              >
                <b-icon pack="mdi" icon="close" size="is-small" />
              </button>
            </div>
          </div>

          <div v-if="drilldownLoading && drilldownActors.length === 0" class="dist-loading-box is-compact">
            <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
            <span>該当する女優を読み込み中...</span>
          </div>

          <div v-else-if="drilldownActors.length === 0" class="dist-empty-msg">
            該当する女優が見つかりませんでした
          </div>

          <template v-else>
            <div
              class="dist-actor-grid"
              :style="{ gridTemplateColumns: `repeat(${drilldownCols}, minmax(0, 1fr))` }"
            >
              <div v-for="actor in drilldownActors" :key="`dist-actor-${actor.id}`" class="dist-actor-cell">
                <ActorCard :actor="actor" :showFace="showFace" :actorList="drilldownActors" />
              </div>
            </div>

            <div v-if="drilldownActors.length < drilldownTotal" class="dist-load-more-wrap">
              <button
                type="button"
                class="dist-load-more-btn"
                :disabled="drilldownLoading"
                @click="loadMoreDrilldown"
              >
                <b-icon v-if="drilldownLoading" pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
                <span v-else>さらに読み込む（残り {{ drilldownTotal - drilldownActors.length }} 名）</span>
              </button>
            </div>
          </template>
        </div>
      </section>
    </template>
  </div>
</template>

<script>
import ky from 'ky'
import ActorCard from './ActorCard.vue'

const RATING_META = [
  { key: 'star_rating', label: '女優総合', shortKey: null },
  { key: 'scene_rating', label: 'シーン総合', shortKey: null },
  { key: 'rating_face', label: '顔', shortKey: 'face' },
  { key: 'rating_bust', label: 'バスト', shortKey: 'bust' },
  { key: 'rating_style', label: 'スタイル', shortKey: 'style' },
  { key: 'rating_vibe', label: '色気', shortKey: 'vibe' },
  { key: 'rating_erotic', label: 'エロさ', shortKey: 'erotic' },
  { key: 'rating_preference', label: '推し度', shortKey: 'preference' }
]

export default {
  name: 'PrimeDistributionView',
  components: { ActorCard },
  props: {
    showFace: {
      type: Boolean,
      default: true
    }
  },
  data () {
    return {
      loading: false,
      hasLoadedOnce: false,
      showUnrated: false,
      showDetailRatings: false,
      hoveredCup: null,
      distribution: {
        total: 0,
        ratings: [],
        cups: [],
        cup_set_count: 0,
        cup_unset_count: 0
      },
      selection: null,
      drilldownActors: [],
      drilldownTotal: 0,
      drilldownLoading: false,
      drilldownSort: 'rating_desc',
      drilldownLimit: 24,
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1440,
      filterReloadTimer: null,
      fetchSeq: 0,
      drilldownSeq: 0
    }
  },
  computed: {
    ratingEnabled () {
      return (this.$store.state.actorList && this.$store.state.actorList.ratingEnabled) || {}
    },
    filtersSignature () {
      const f = Object.assign({}, (this.$store.state.actorList && this.$store.state.actorList.filters) || {})
      delete f.cardSize
      delete f.sort
      delete f.jumpTo
      return JSON.stringify(f)
    },
    cardSize () {
      return (this.$store.state.actorList && this.$store.state.actorList.filters && this.$store.state.actorList.filters.cardSize) || '2'
    },
    drilldownCols () {
      const w = this.viewportWidth
      const sz = String(this.cardSize)
      if (w < 640) return sz === '1' ? 3 : 2
      if (w < 960) return sz === '1' ? 4 : (sz === '2' ? 3 : 2)
      if (w < 1280) return sz === '1' ? 6 : (sz === '2' ? 5 : (sz === '3' ? 4 : 3))
      if (sz === '1') return 8
      if (sz === '2') return 6
      if (sz === '3') return 5
      return 4
    },
    displayStars () {
      return this.showUnrated ? [5, 4, 3, 2, 1, 0] : [5, 4, 3, 2, 1]
    },
    visibleRatingItems () {
      const map = {}
      ;(this.distribution.ratings || []).forEach(r => {
        map[r.key] = r
      })
      return RATING_META
        .filter(m => !m.shortKey || this.ratingEnabled[m.shortKey] !== false)
        .map(m => {
          const found = map[m.key] || { key: m.key, buckets: [0, 0, 0, 0, 0, 0], rated_count: 0, avg: 0 }
          return {
            key: m.key,
            label: m.label,
            buckets: Array.isArray(found.buckets) ? found.buckets : [0, 0, 0, 0, 0, 0],
            rated_count: found.rated_count || 0,
            avg: found.avg || 0
          }
        })
    },
    overallRatingItem () {
      return (this.distribution.ratings || []).find(r => r.key === 'star_rating') || null
    },
    overallRatedCount () {
      return this.overallRatingItem ? (this.overallRatingItem.rated_count || 0) : 0
    },
    overallRatedPct () {
      if (!this.distribution.total) return '0.0'
      return ((this.overallRatedCount / this.distribution.total) * 100).toFixed(1)
    },
    overallAvgDisplay () {
      if (!this.overallRatingItem || !this.overallRatingItem.rated_count) return '-'
      return Number(this.overallRatingItem.avg || 0).toFixed(2)
    },
    cupSetPct () {
      if (!this.distribution.total) return '0.0'
      return ((this.distribution.cup_set_count / this.distribution.total) * 100).toFixed(1)
    },
    visibleCupItems () {
      const list = Array.isArray(this.distribution.cups) ? this.distribution.cups : []
      return this.showUnrated ? list : list.filter(c => c.cup !== '__UNSET__')
    },
    maxCupCount () {
      const list = this.visibleCupItems
      if (!list.length) return 1
      return Math.max(1, ...list.map(c => c.count || 0))
    },
    cupDenominator () {
      return this.showUnrated ? Math.max(1, this.distribution.total) : Math.max(1, this.distribution.cup_set_count)
    },
    cupPieTotal () {
      return this.visibleCupItems.reduce((sum, c) => sum + (c.count || 0), 0)
    },
    cupPieSlices () {
      const items = this.visibleCupItems.filter(c => (c.count || 0) > 0)
      const total = items.reduce((sum, c) => sum + c.count, 0)
      if (total <= 0) return []

      const cx = 100
      const cy = 100
      const outerR = 88
      const innerR = 52
      const setCount = Math.max(1, items.filter(c => c.cup !== '__UNSET__').length)
      let setIdx = 0
      let angle = -Math.PI / 2

      return items.map(c => {
        const frac = c.count / total
        const sweep = frac * Math.PI * 2
        const startAngle = angle
        const endAngle = angle + sweep
        const midAngle = startAngle + sweep / 2
        angle = endAngle

        let color = '#64748b'
        if (c.cup !== '__UNSET__') {
          const ratio = setCount > 1 ? setIdx / (setCount - 1) : 0.5
          const hue = Math.round((190 + ratio * 235) % 360)
          const light = setIdx % 2 === 0 ? 58 : 48
          color = `hsl(${hue}, 78%, ${light}%)`
          setIdx++
        }

        const isFullCircle = items.length === 1 || frac >= 0.9999
        let path = ''
        if (!isFullCircle) {
          const x1 = cx + outerR * Math.cos(startAngle)
          const y1 = cy + outerR * Math.sin(startAngle)
          const x2 = cx + outerR * Math.cos(endAngle)
          const y2 = cy + outerR * Math.sin(endAngle)
          const x3 = cx + innerR * Math.cos(endAngle)
          const y3 = cy + innerR * Math.sin(endAngle)
          const x4 = cx + innerR * Math.cos(startAngle)
          const y4 = cy + innerR * Math.sin(startAngle)
          const largeArc = sweep > Math.PI ? 1 : 0
          path = [
            `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
            `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
            `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
            `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
            'Z'
          ].join(' ')
        }

        const shortLabel = c.cup === '__UNSET__' ? '未設定' : `${c.cup}カップ`
        return {
          cup: c.cup,
          count: c.count,
          pct: (frac * 100).toFixed(1),
          shortLabel,
          label: shortLabel,
          color,
          midAngle,
          isFullCircle,
          path
        }
      })
    },
    activeCupPieInfo () {
      const activeKey = this.hoveredCup || (this.selection && this.selection.type === 'cup' ? this.selection.cup : null)
      if (!activeKey) return null
      return this.cupPieSlices.find(s => s.cup === activeKey) || null
    },
    topCupLabel () {
      const setCups = (this.distribution.cups || []).filter(c => c.cup !== '__UNSET__')
      if (!setCups.length) return '-'
      let top = setCups[0]
      for (let i = 1; i < setCups.length; i++) {
        if (setCups[i].count > top.count) top = setCups[i]
      }
      return `${top.cup}カップ (${top.count}名)`
    }
  },
  watch: {
    filtersSignature () {
      if (this.filterReloadTimer) clearTimeout(this.filterReloadTimer)
      this.filterReloadTimer = setTimeout(() => {
        this.fetchDistribution()
        if (this.selection) {
          this.loadDrilldownActors(true)
        }
      }, 150)
    }
  },
  mounted () {
    window.addEventListener('resize', this.handleResize, { passive: true })
    this.handleResize()
    this.fetchDistribution()
  },
  beforeDestroy () {
    window.removeEventListener('resize', this.handleResize)
    if (this.filterReloadTimer) clearTimeout(this.filterReloadTimer)
  },
  methods: {
    handleResize () {
      this.viewportWidth = window.innerWidth || 1440
    },
    buildBaseFilterPayload () {
      const src = (this.$store.state.actorList && this.$store.state.actorList.filters) || {}
      const payload = JSON.parse(JSON.stringify(src))
      delete payload.cardSize
      payload.jumpTo = ''
      return payload
    },
    async fetchDistribution () {
      const seq = ++this.fetchSeq
      this.loading = true
      try {
        const payload = this.buildBaseFilterPayload()
        const data = await ky.post('/api_custom/actor/distribution', { json: payload }).json()
        if (seq !== this.fetchSeq) return
        this.distribution = {
          total: data.total || 0,
          ratings: Array.isArray(data.ratings) ? data.ratings : [],
          cups: Array.isArray(data.cups) ? data.cups : [],
          cup_set_count: data.cup_set_count || 0,
          cup_unset_count: data.cup_unset_count || 0
        }
        this.hasLoadedOnce = true
      } catch (err) {
        console.error('Failed to load actor distribution:', err)
      } finally {
        if (seq === this.fetchSeq) {
          this.loading = false
        }
      }
    },
    getRatingTotalForDisplay (item) {
      if (this.showUnrated) {
        return this.distribution.total || 0
      }
      return item.rated_count || 0
    },
    getNonZeroDisplayStars (item) {
      return this.displayStars.filter(star => (item.buckets[star] || 0) > 0)
    },
    getStackedSegmentPct (item, star) {
      const denom = this.getRatingTotalForDisplay(item)
      if (denom <= 0) return 0
      return ((item.buckets[star] || 0) / denom) * 100
    },
    getRatingBarWidthPct (item, star) {
      const counts = this.displayStars.map(s => item.buckets[s] || 0)
      const maxVal = Math.max(1, ...counts)
      const val = item.buckets[star] || 0
      if (val === 0) return 0
      return Math.max(3, (val / maxVal) * 100)
    },
    getRatingSharePct (item, star) {
      const denom = this.getRatingTotalForDisplay(item)
      if (denom <= 0) return '0.0'
      return (((item.buckets[star] || 0) / denom) * 100).toFixed(1)
    },
    getCupSharePct (count) {
      if (!this.cupDenominator) return '0.0'
      return ((count / this.cupDenominator) * 100).toFixed(1)
    },
    getCupSliceTransform (slice) {
      const isHighlighted = this.hoveredCup === slice.cup || this.isCupSelected(slice.cup)
      if (!isHighlighted || slice.isFullCircle) return ''
      const offset = 6
      const dx = (Math.cos(slice.midAngle) * offset).toFixed(2)
      const dy = (Math.sin(slice.midAngle) * offset).toFixed(2)
      return `translate(${dx}, ${dy})`
    },
    getCupBarStyle (c, idx) {
      const h = c.count > 0 ? Math.max(6, (c.count / this.maxCupCount) * 100) : 0
      if (c.cup === '__UNSET__') {
        return {
          height: h + '%',
          background: 'linear-gradient(180deg, #64748b 0%, #475569 100%)'
        }
      }
      const totalSet = Math.max(1, this.visibleCupItems.filter(x => x.cup !== '__UNSET__').length)
      const ratio = totalSet > 1 ? idx / (totalSet - 1) : 0.5
      const hue = Math.round(195 + ratio * 125) // cyan -> blue -> purple -> magenta
      return {
        height: h + '%',
        background: `linear-gradient(180deg, hsl(${hue}, 82%, 62%) 0%, hsl(${hue}, 74%, 44%) 100%)`
      }
    },
    isRatingSelected (key, star) {
      return !!(this.selection && this.selection.type === 'rating' && this.selection.key === key && this.selection.star === star)
    },
    isCupSelected (cup) {
      return !!(this.selection && this.selection.type === 'cup' && this.selection.cup === cup)
    },
    selectRatingBucket (item, star) {
      if ((item.buckets[star] || 0) === 0) return
      if (this.isRatingSelected(item.key, star)) {
        this.clearSelection()
        return
      }
      const starLabel = star === 0 ? '未評価' : `★${star}`
      this.selection = {
        type: 'rating',
        key: item.key,
        star,
        title: `${item.label}：${starLabel}`
      }
      this.loadDrilldownActors(true)
      this.scrollToDrilldown()
    },
    selectCupBucket (c) {
      if (!c || c.count === 0) return
      if (this.isCupSelected(c.cup)) {
        this.clearSelection()
        return
      }
      this.selection = {
        type: 'cup',
        cup: c.cup,
        title: c.cup === '__UNSET__' ? 'バストカップ：未設定' : `バストカップ：${c.cup}カップ`
      }
      this.loadDrilldownActors(true)
      this.scrollToDrilldown()
    },
    clearSelection () {
      this.selection = null
      this.drilldownActors = []
      this.drilldownTotal = 0
    },
    scrollToDrilldown () {
      this.$nextTick(() => {
        const el = this.$refs.drilldownSection
        if (!el) return
        const rect = el.getBoundingClientRect()
        if (rect.top > window.innerHeight - 140 || rect.top < 0) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      })
    },
    buildDrilldownPayload (offset) {
      const payload = this.buildBaseFilterPayload()
      payload.offset = offset
      payload.limit = this.drilldownLimit
      payload.sort = this.drilldownSort

      if (this.selection.type === 'rating') {
        if (!payload.rating_filters || typeof payload.rating_filters !== 'object') {
          payload.rating_filters = {}
        }
        if (!payload.rating_filter_enabled || typeof payload.rating_filter_enabled !== 'object') {
          payload.rating_filter_enabled = {}
        }
        payload.rating_filter_enabled[this.selection.key] = true
        payload.rating_filters[this.selection.key] = [this.selection.star]
      } else if (this.selection.type === 'cup') {
        payload.cup_sizes = [this.selection.cup]
      }
      return payload
    },
    async loadDrilldownActors (reset = true) {
      if (!this.selection) return
      const seq = ++this.drilldownSeq
      const offset = reset ? 0 : this.drilldownActors.length
      if (reset) {
        this.drilldownActors = []
        this.drilldownTotal = 0
      }
      this.drilldownLoading = true
      try {
        const payload = this.buildDrilldownPayload(offset)
        const data = await ky.post('/api/actor/list', { json: payload }).json()
        if (seq !== this.drilldownSeq) return
        const incoming = Array.isArray(data.actors) ? data.actors : []
        this.drilldownActors = reset ? incoming : [...this.drilldownActors, ...incoming]
        this.drilldownTotal = data.results || 0
      } catch (err) {
        console.error('Failed to load drilldown actors:', err)
      } finally {
        if (seq === this.drilldownSeq) {
          this.drilldownLoading = false
        }
      }
    },
    loadMoreDrilldown () {
      if (this.drilldownLoading || this.drilldownActors.length >= this.drilldownTotal) return
      this.loadDrilldownActors(false)
    },
    openInResultsTab () {
      if (!this.selection) return
      const f = this.$store.state.actorList.filters
      if (this.selection.type === 'rating') {
        if (!f.rating_filters) this.$set(f, 'rating_filters', {})
        if (!f.rating_filter_enabled) this.$set(f, 'rating_filter_enabled', {})
        this.$set(f.rating_filter_enabled, this.selection.key, true)
        this.$set(f.rating_filters, this.selection.key, [this.selection.star])
      } else if (this.selection.type === 'cup') {
        this.$set(f, 'cup_sizes', [this.selection.cup])
      }
      this.$store.commit('actorList/setCollectionView', 'results')
      const st = Object.assign({}, f)
      delete st.cardSize
      const q = Buffer.from(JSON.stringify(st)).toString('base64')
      this.$router.push({
        name: 'actorsCollection',
        query: { q }
      }).catch(() => {
        this.$store.dispatch('actorList/load', { offset: 0 })
      })
    }
  }
}
</script>

<style scoped>
.dist-root {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  color: #e6eef7;
  padding-bottom: 3.5rem;
}

/* 上部KPI & コントロール */
.dist-top-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  justify-content: space-between;
  gap: 0.9rem;
}

.dist-kpi-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(180px, 1fr));
  gap: 0.75rem;
  flex: 1 1 560px;
}

.dist-kpi-card {
  background: linear-gradient(145deg, #17222d 0%, #121b24 100%);
  border: 1px solid #253445;
  border-radius: 10px;
  padding: 0.85rem 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.dist-kpi-label {
  font-size: 0.76rem;
  color: #8ba3bc;
  font-weight: 600;
}

.dist-kpi-value {
  font-size: 1.45rem;
  font-weight: 700;
  color: #f4f8fc;
  line-height: 1.2;
}

.dist-kpi-unit {
  font-size: 0.82rem;
  font-weight: 500;
  color: #9bb0c6;
  margin-left: 2px;
}

.dist-kpi-pct {
  font-size: 0.82rem;
  font-weight: 600;
  color: #54c6f5;
  margin-left: 4px;
}

.dist-kpi-sub {
  font-size: 0.75rem;
  color: #7b93ab;
}

.dist-star-gold {
  color: #f5c518;
  font-weight: 700;
}

.dist-cup-highlight {
  color: #c084fc;
}

.dist-controls {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  background: #141e28;
  border: 1px solid #253445;
  border-radius: 10px;
  padding: 0.65rem 0.95rem;
}

.dist-toggle-label {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.82rem;
  color: #cbd8e6;
  cursor: pointer;
  user-select: none;
}

.dist-toggle-checkbox {
  accent-color: #00a8e1;
  width: 15px;
  height: 15px;
  cursor: pointer;
}

.dist-refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  background: #1e2d3c;
  border: 1px solid #31465c;
  color: #d7e4f2;
  border-radius: 6px;
  padding: 0.38rem 0.75rem;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.dist-refresh-btn:hover:not(:disabled) {
  background: #273a4d;
  border-color: #00a8e1;
  color: #ffffff;
}

.dist-refresh-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

/* セクション共通 */
.dist-section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.dist-section-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
}

.dist-section-title-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.55rem;
}

.dist-badge {
  font-size: 0.66rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  padding: 0.2rem 0.5rem;
  border-radius: 4px;
}

.dist-badge.is-rating {
  background: rgba(245, 197, 24, 0.16);
  color: #f5c518;
  border: 1px solid rgba(245, 197, 24, 0.35);
}

.dist-badge.is-cup {
  background: rgba(192, 132, 252, 0.16);
  color: #d8b4fe;
  border: 1px solid rgba(192, 132, 252, 0.35);
}

.dist-section-title {
  font-size: 1.05rem;
  font-weight: 700;
  color: #f1f6fb;
  margin: 0;
}

.dist-section-hint {
  font-size: 0.76rem;
  color: #829ab3;
}

/* 凡例 */
.dist-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
  font-size: 0.75rem;
  color: #b7c8da;
}

.dist-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.dist-legend-dot {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  display: inline-block;
}

/* スター別カラー */
.is-star-5 { --star-color: #f5c518; --star-bg: linear-gradient(90deg, #eab308, #facc15); }
.is-star-4 { --star-color: #fb923c; --star-bg: linear-gradient(90deg, #ea580c, #fb923c); }
.is-star-3 { --star-color: #38bdf8; --star-bg: linear-gradient(90deg, #0284c7, #38bdf8); }
.is-star-2 { --star-color: #818cf8; --star-bg: linear-gradient(90deg, #4f46e5, #818cf8); }
.is-star-1 { --star-color: #fb7185; --star-bg: linear-gradient(90deg, #e11d48, #fb7185); }
.is-star-0 { --star-color: #94a3b8; --star-bg: linear-gradient(90deg, #475569, #64748b); }

.dist-legend-dot.is-star-5,
.dist-legend-dot.is-star-4,
.dist-legend-dot.is-star-3,
.dist-legend-dot.is-star-2,
.dist-legend-dot.is-star-1,
.dist-legend-dot.is-star-0 {
  background: var(--star-color);
}

/* 100%積み上げ比較カード */
.dist-compare-card {
  background: #141e28;
  border: 1px solid #243343;
  border-radius: 10px;
  padding: 0.85rem 1rem;
}

.dist-compare-title {
  font-size: 0.8rem;
  font-weight: 600;
  color: #9cb3c9;
  margin-bottom: 0.65rem;
}

.dist-stacked-list {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.dist-stacked-row {
  display: grid;
  grid-template-columns: 128px 1fr 54px;
  align-items: center;
  gap: 0.65rem;
}

.dist-stacked-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.8rem;
  gap: 0.35rem;
}

.dist-stacked-name {
  color: #e2ecf6;
  font-weight: 600;
  white-space: nowrap;
}

.dist-stacked-avg {
  font-size: 0.72rem;
  color: #f5c518;
  font-weight: 700;
}

.dist-stacked-avg.is-empty {
  color: #64748b;
}

.dist-stacked-bar {
  display: flex;
  height: 20px;
  background: #0d141c;
  border-radius: 5px;
  overflow: hidden;
  border: 1px solid #223142;
}

.dist-stacked-seg {
  border: none;
  padding: 0;
  height: 100%;
  background: var(--star-bg);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: filter 0.14s ease, box-shadow 0.14s ease;
  position: relative;
}

.dist-stacked-seg + .dist-stacked-seg {
  border-left: 1px solid rgba(15, 23, 30, 0.45);
}

.dist-stacked-seg:hover {
  filter: brightness(1.18);
  z-index: 2;
}

.dist-stacked-seg.is-selected {
  box-shadow: inset 0 0 0 2px #ffffff;
  filter: brightness(1.2);
  z-index: 3;
}

.dist-stacked-seg-text {
  font-size: 0.68rem;
  font-weight: 800;
  color: #0b1219;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.25);
  pointer-events: none;
}

.dist-stacked-empty {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.7rem;
  color: #64748b;
}

.dist-stacked-count {
  text-align: right;
  font-size: 0.74rem;
  color: #8ba3bc;
  font-variant-numeric: tabular-nums;
}

/* 各評価項目カードグリッド */
.dist-rating-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 0.85rem;
}

.dist-rating-card {
  background: #141e28;
  border: 1px solid #243343;
  border-radius: 10px;
  padding: 0.85rem 0.95rem;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.dist-rating-card.has-active {
  border-color: #00a8e1;
  box-shadow: 0 0 0 1px rgba(0, 168, 225, 0.35), 0 6px 18px rgba(0, 168, 225, 0.12);
}

.dist-rating-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.dist-rating-card-title {
  font-size: 0.92rem;
  font-weight: 700;
  color: #f1f6fb;
}

.dist-rating-card-meta {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.dist-avg-pill {
  font-size: 0.72rem;
  font-weight: 700;
  color: #f5c518;
  background: rgba(245, 197, 24, 0.12);
  border: 1px solid rgba(245, 197, 24, 0.3);
  border-radius: 999px;
  padding: 0.1rem 0.45rem;
}

.dist-rated-pill {
  font-size: 0.72rem;
  color: #8ba3bc;
}

.dist-bar-rows {
  display: flex;
  flex-direction: column;
  gap: 0.32rem;
}

.dist-bar-row {
  display: grid;
  grid-template-columns: 44px 1fr 38px 46px;
  align-items: center;
  gap: 0.45rem;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  padding: 0.24rem 0.35rem;
  cursor: pointer;
  color: inherit;
  text-align: left;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.dist-bar-row:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.05);
  border-color: #344a60;
}

.dist-bar-row.is-selected {
  background: rgba(0, 168, 225, 0.15);
  border-color: #00a8e1;
}

.dist-bar-row.is-zero {
  opacity: 0.42;
  cursor: default;
}

.dist-bar-star {
  font-size: 0.76rem;
  font-weight: 700;
  color: var(--star-color);
}

.dist-bar-track {
  height: 11px;
  background: #0d141c;
  border-radius: 999px;
  overflow: hidden;
  display: block;
}

.dist-bar-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--star-bg);
  transition: width 0.28s ease;
}

.dist-bar-num {
  text-align: right;
  font-size: 0.78rem;
  font-weight: 700;
  color: #e6eef7;
  font-variant-numeric: tabular-nums;
}

.dist-bar-pct {
  text-align: right;
  font-size: 0.71rem;
  color: #8ba3bc;
  font-variant-numeric: tabular-nums;
}

/* 上段2カラム概要レイアウト (左: 構成比サマリー / 右: カップ円グラフ) */
.dist-overview-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 0.9rem;
  align-items: stretch;
}

.dist-card-header-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}

.dist-card-title {
  font-size: 0.96rem;
  font-weight: 700;
  color: #f1f6fb;
  margin: 0;
}

/* 個別評価 展開/折りたたみバー */
.dist-accordion-bar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  background: #141e28;
  border: 1px solid #243343;
  border-radius: 10px;
  padding: 0.7rem 1rem;
  color: #e6eef7;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.dist-accordion-bar:hover {
  background: #192634;
  border-color: #354d66;
}

.dist-accordion-bar.is-open {
  border-color: rgba(0, 168, 225, 0.45);
}

.dist-accordion-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.dist-accordion-title {
  font-size: 0.94rem;
  font-weight: 700;
  color: #f1f6fb;
}

.dist-accordion-count {
  font-size: 0.75rem;
  color: #8ba3bc;
}

.dist-accordion-state {
  font-size: 0.78rem;
  font-weight: 600;
  color: #54c6f5;
  white-space: nowrap;
}

/* カップ分布 円グラフ */
.dist-cup-summary-text {
  font-size: 0.75rem;
  color: #8ba3bc;
}

.dist-cup-card {
  background: #141e28;
  border: 1px solid #243343;
  border-radius: 10px;
  padding: 0.85rem 1rem;
  display: flex;
  flex-direction: column;
}

.dist-pie-layout {
  display: flex;
  align-items: center;
  gap: 1rem;
  flex: 1;
  min-height: 210px;
}

.dist-pie-svg-wrap {
  position: relative;
  width: 196px;
  height: 196px;
  flex-shrink: 0;
}

.dist-pie-svg {
  width: 100%;
  height: 100%;
  overflow: visible;
}

.dist-pie-slice {
  cursor: pointer;
  stroke: #141e28;
  stroke-width: 1.5;
  transition: transform 0.18s ease, filter 0.15s ease, opacity 0.15s ease;
}

.dist-pie-slice.is-hovered,
.dist-pie-slice.is-selected {
  filter: brightness(1.16) drop-shadow(0 0 6px rgba(0, 168, 225, 0.45));
  stroke: #ffffff;
  stroke-width: 1.8;
}

.dist-pie-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  text-align: center;
}

.dist-pie-center-sub {
  font-size: 0.7rem;
  color: #8ba3bc;
  font-weight: 600;
}

.dist-pie-center-label {
  font-size: 0.78rem;
  font-weight: 800;
  color: #f1f6fb;
}

.dist-pie-center-count {
  font-size: 1.25rem;
  font-weight: 800;
  color: #ffffff;
  line-height: 1.15;
}

.dist-pie-center-count span {
  font-size: 0.72rem;
  font-weight: 500;
  color: #9cb3c9;
  margin-left: 2px;
}

.dist-pie-center-pct {
  font-size: 0.72rem;
  font-weight: 700;
  color: #54c6f5;
}

.dist-pie-legend {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(122px, 1fr));
  gap: 0.32rem;
  max-height: 215px;
  overflow-y: auto;
  padding-right: 2px;
}

.dist-pie-legend-item {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  background: #0e161f;
  border: 1px solid #223244;
  border-radius: 6px;
  padding: 0.28rem 0.45rem;
  color: inherit;
  font-size: 0.74rem;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.dist-pie-legend-item:hover,
.dist-pie-legend-item.is-hovered {
  background: #1a2837;
  border-color: #3a546f;
}

.dist-pie-legend-item.is-selected {
  background: rgba(0, 168, 225, 0.16);
  border-color: #00a8e1;
}

.dist-pie-legend-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dist-pie-legend-cup {
  font-weight: 700;
  color: #f1f6fb;
  white-space: nowrap;
}

.dist-pie-legend-count {
  margin-left: auto;
  font-weight: 700;
  color: #d6e3f0;
  font-variant-numeric: tabular-nums;
}

.dist-pie-legend-pct {
  font-size: 0.68rem;
  color: #829ab3;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 1080px) {
  .dist-overview-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 600px) {
  .dist-pie-layout {
    flex-direction: column;
  }
  .dist-pie-legend {
    width: 100%;
  }
}

/* ドリルダウン（該当女優一覧） */
.dist-drilldown-placeholder {
  background: #131d26;
  border: 1px dashed #2e4257;
  border-radius: 10px;
  padding: 2rem 1.25rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.65rem;
  color: #8ba3bc;
  text-align: center;
}

.dist-placeholder-text {
  font-size: 0.88rem;
}

.dist-placeholder-text strong {
  color: #e6eef7;
}

.dist-drilldown-panel {
  background: #131d27;
  border: 1px solid #00a8e1;
  border-radius: 12px;
  padding: 1rem 1.1rem 1.25rem;
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.38);
  display: flex;
  flex-direction: column;
  gap: 0.95rem;
}

.dist-drilldown-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding-bottom: 0.75rem;
  border-bottom: 1px solid #243547;
}

.dist-drilldown-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
}

.dist-drilldown-chip {
  font-size: 0.92rem;
  font-weight: 800;
  padding: 0.32rem 0.8rem;
  border-radius: 999px;
}

.dist-drilldown-chip.is-rating {
  background: rgba(245, 197, 24, 0.16);
  color: #fde047;
  border: 1px solid rgba(245, 197, 24, 0.45);
}

.dist-drilldown-chip.is-cup {
  background: rgba(192, 132, 252, 0.16);
  color: #e9d5ff;
  border: 1px solid rgba(192, 132, 252, 0.45);
}

.dist-drilldown-count {
  font-size: 0.84rem;
  color: #a9bfd4;
  font-weight: 600;
}

.dist-drilldown-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.55rem;
}

.dist-sort-wrap {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}

.dist-sort-label {
  font-size: 0.76rem;
  color: #8ba3bc;
}

.dist-sort-select {
  background: #1b2836;
  border: 1px solid #30455a;
  color: #e6eef7;
  border-radius: 6px;
  padding: 0.32rem 0.55rem;
  font-size: 0.78rem;
  outline: none;
}

.dist-sort-select:focus {
  border-color: #00a8e1;
}

.dist-apply-results-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  background: #00a8e1;
  border: none;
  color: #07131d;
  border-radius: 6px;
  padding: 0.38rem 0.78rem;
  font-size: 0.78rem;
  font-weight: 700;
  cursor: pointer;
  transition: filter 0.15s ease;
}

.dist-apply-results-btn:hover {
  filter: brightness(1.12);
}

.dist-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #1e2d3c;
  border: 1px solid #31465c;
  color: #cbd8e6;
  border-radius: 6px;
  width: 30px;
  height: 30px;
  cursor: pointer;
}

.dist-close-btn:hover {
  background: #2b3f54;
  color: #ffffff;
}

.dist-actor-grid {
  display: grid;
  gap: 0.75rem;
}

.dist-actor-cell {
  min-width: 0;
}

.dist-load-more-wrap {
  display: flex;
  justify-content: center;
  padding-top: 0.4rem;
}

.dist-load-more-btn {
  background: #1d2d3d;
  border: 1px solid #334c64;
  color: #e6eef7;
  border-radius: 999px;
  padding: 0.48rem 1.4rem;
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.dist-load-more-btn:hover:not(:disabled) {
  background: #263b50;
  border-color: #00a8e1;
}

.dist-loading-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  padding: 3rem 1rem;
  color: #9cb3c9;
  font-size: 0.9rem;
}

.dist-loading-box.is-compact {
  padding: 1.5rem 1rem;
}

.dist-empty-msg {
  text-align: center;
  padding: 1.75rem 1rem;
  color: #829ab3;
  font-size: 0.86rem;
}

@media (max-width: 768px) {
  .dist-kpi-grid {
    grid-template-columns: 1fr;
  }
  .dist-stacked-row {
    grid-template-columns: 100px 1fr 44px;
  }
}
</style>
