<template>
  <div class="actor-rating-genres" :class="{ 'is-compact': compact, 'is-dark': dark, 'is-grid-2x2': grid2x2 }">
    <div class="ratings-box" :class="{ 'has-radar': grid2x2 }">
      <div class="ratings-grid" :style="ratingsGridStyle">
        <div v-for="item in visibleRatingItems" :key="item.key" class="rating-row-item">
          <div class="rating-row">
            <span class="rating-label">{{ item.label }}</span>
            <star-rating
              :key="`${actor.id}-${item.key}`"
              :rating="actor[item.key] || 0"
              :read-only="item.key === 'star_rating'"
              @rating-selected="val => setRating(item.key, val)"
              :increment="item.key === 'star_rating' ? 0.1 : 1"
              :star-size="compact ? 15 : 18"
              :show-rating="true"
              :active-color="item.key === 'star_rating' ? '#ffd055' : '#48c774'"
            />
            <b-tooltip v-if="item.key !== 'star_rating'" :label="$t('Reset Rating')" position="is-right" :delay="250">
              <b-icon
                pack="mdi"
                icon="autorenew"
                size="is-small"
                class="reset-icon"
                @click.native="setRating(item.key, 0)"
              />
            </b-tooltip>
          </div>
          <div v-if="item.key === 'rating_bust'" class="bust-genre-pills">
            <button
              v-for="tag in bustGenreOptions"
              :key="tag"
              type="button"
              class="genre-pill-btn is-bust-sub"
              :class="{ 'is-selected': selectedGenres.includes(tag) }"
              @click="toggleGenre(tag)"
            >
              {{ tag }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="grid2x2 && radarItems.length >= 3" class="radar-chart-wrap" aria-label="評価レーダーチャート">
        <svg viewBox="0 0 176 124" class="radar-chart-svg">
          <defs>
            <linearGradient id="actorRadarFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#34d399" stop-opacity="0.52" />
              <stop offset="100%" stop-color="#10b981" stop-opacity="0.24" />
            </linearGradient>
          </defs>
          <!-- 5段階グリッド六角形 -->
          <polygon
            v-for="ring in radarGridRings"
            :key="`ring-${ring.level}`"
            :points="ring.points"
            class="radar-grid-ring"
          />
          <!-- 放射軸 -->
          <line
            v-for="axis in radarAxes"
            :key="`axis-${axis.key}`"
            :x1="radarCenter.x"
            :y1="radarCenter.y"
            :x2="axis.x2"
            :y2="axis.y2"
            class="radar-grid-axis"
          />
          <!-- データポリゴン -->
          <polygon
            v-if="radarHasData"
            :points="radarPolygonPoints"
            class="radar-data-polygon"
          />
          <!-- データ頂点ドット -->
          <circle
            v-for="pt in radarDataDots"
            :key="`dot-${pt.key}`"
            :cx="pt.x"
            :cy="pt.y"
            r="2.2"
            class="radar-data-dot"
          />
          <!-- ラベル -->
          <text
            v-for="lbl in radarLabels"
            :key="`lbl-${lbl.key}`"
            :x="lbl.x"
            :y="lbl.y"
            :text-anchor="lbl.anchor"
            :dx="lbl.dx"
            :dy="lbl.dy"
            class="radar-axis-label"
          >
            {{ lbl.label }}
          </text>
        </svg>
      </div>
    </div>

    <div class="genre-tags-section">
      <div class="genre-buttons">
        <button
          v-for="tag in generalGenreOptions"
          :key="tag"
          type="button"
          class="genre-pill-btn"
          :class="{ 'is-selected': selectedGenres.includes(tag) }"
          @click="toggleGenre(tag)"
        >
          {{ tag }}
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import ky from 'ky'
import StarRating from 'vue-star-rating'

const BUST_GENRE_OPTIONS = ['爆乳', '美乳', 'やわ乳', '乳首']
const GENRE_OPTIONS = ['美少女', 'お姉さん', '人妻', '癒し', 'エロ', '爆乳', '美乳', 'やわ乳', '乳首', 'グラマー', '肉感', 'ハーフ', '欧米']

export default {
  name: 'ActorRatingAndGenres',
  components: { StarRating },
  props: {
    actor: {
      type: Object,
      required: true
    },
    compact: {
      type: Boolean,
      default: false
    },
    dark: {
      type: Boolean,
      default: false
    },
    excludeOverall: {
      type: Boolean,
      default: false
    },
    grid2x2: {
      type: Boolean,
      default: false
    }
  },
  data () {
    return {
      genreOptions: GENRE_OPTIONS,
      bustGenreOptions: BUST_GENRE_OPTIONS,
      ratingItems: [
        { key: 'rating_face', shortKey: 'face', label: '顔' },
        { key: 'rating_bust', shortKey: 'bust', label: 'バスト' },
        { key: 'rating_style', shortKey: 'style', label: 'スタイル' },
        { key: 'rating_vibe', shortKey: 'vibe', label: '色気' },
        { key: 'rating_erotic', shortKey: 'erotic', label: 'エロさ' },
        { key: 'rating_preference', shortKey: 'preference', label: '推し度' },
        { key: 'star_rating', shortKey: null, label: '総合' }
      ]
    }
  },
  computed: {
    ratingEnabled () {
      return (this.$store.state.actorList && this.$store.state.actorList.ratingEnabled) || {
        face: true,
        bust: true,
        style: true,
        vibe: true,
        erotic: true,
        preference: true
      }
    },
    visibleRatingItems () {
      return this.ratingItems.filter(item => {
        if (item.key === 'star_rating') return !this.excludeOverall
        return this.ratingEnabled[item.shortKey] !== false
      })
    },
    generalGenreOptions () {
      const hasBustRow = this.visibleRatingItems.some(item => item.key === 'rating_bust')
      if (!hasBustRow) return this.genreOptions
      return this.genreOptions.filter(tag => !this.bustGenreOptions.includes(tag))
    },
    ratingsGridStyle () {
      if (!this.grid2x2) return {}
      const rows = Math.max(1, Math.ceil(this.visibleRatingItems.length / 2))
      return { gridTemplateRows: `repeat(${rows}, auto)` }
    },
    selectedGenres () {
      if (!this.actor || !this.actor.genre_tags) return []
      try {
        const parsed = JSON.parse(this.actor.genre_tags)
        return Array.isArray(parsed) ? parsed : []
      } catch (e) {
        return []
      }
    },
    radarCenter () {
      return { x: 88, y: 62 }
    },
    radarRadius () {
      return 38
    },
    radarItems () {
      return this.ratingItems.filter(item => item.shortKey && this.ratingEnabled[item.shortKey] !== false)
    },
    radarGridRings () {
      const { x: cx, y: cy } = this.radarCenter
      const R = this.radarRadius
      const n = this.radarItems.length
      if (n < 3) return []
      return [1, 2, 3, 4, 5].map(level => {
        const r = R * (level / 5)
        const points = this.radarItems.map((_, idx) => {
          const rad = ((-90 + (360 / n) * idx) * Math.PI) / 180
          return `${(cx + r * Math.cos(rad)).toFixed(1)},${(cy + r * Math.sin(rad)).toFixed(1)}`
        }).join(' ')
        return { level, points }
      })
    },
    radarAxes () {
      const { x: cx, y: cy } = this.radarCenter
      const R = this.radarRadius
      const n = this.radarItems.length
      if (n < 3) return []
      return this.radarItems.map((item, idx) => {
        const rad = ((-90 + (360 / n) * idx) * Math.PI) / 180
        return {
          key: item.key,
          x2: (cx + R * Math.cos(rad)).toFixed(1),
          y2: (cy + R * Math.sin(rad)).toFixed(1)
        }
      })
    },
    radarDataPoints () {
      const { x: cx, y: cy } = this.radarCenter
      const R = this.radarRadius
      const n = this.radarItems.length
      if (n < 3) return []
      return this.radarItems.map((item, idx) => {
        const val = Math.max(0, Math.min(5, Number(this.actor && this.actor[item.key]) || 0))
        const r = R * (val / 5)
        const rad = ((-90 + (360 / n) * idx) * Math.PI) / 180
        return {
          key: item.key,
          val,
          x: (cx + r * Math.cos(rad)).toFixed(1),
          y: (cy + r * Math.sin(rad)).toFixed(1)
        }
      })
    },
    radarHasData () {
      return this.radarDataPoints.some(pt => pt.val > 0)
    },
    radarDataDots () {
      return this.radarDataPoints.filter(pt => pt.val > 0)
    },
    radarPolygonPoints () {
      return this.radarDataPoints.map(pt => `${pt.x},${pt.y}`).join(' ')
    },
    radarLabels () {
      const { x: cx, y: cy } = this.radarCenter
      const labelR = this.radarRadius + 8
      const n = this.radarItems.length
      if (n < 3) return []
      return this.radarItems.map((item, idx) => {
        const rad = ((-90 + (360 / n) * idx) * Math.PI) / 180
        const cos = Math.cos(rad)
        const sin = Math.sin(rad)
        let anchor = 'middle'
        let dx = '0'
        let dy = sin < 0 ? '-3' : '10'
        if (cos >= 0.25) {
          anchor = 'start'
          dx = '3'
          dy = sin < -0.2 ? '2' : (sin > 0.2 ? '5' : '3')
        } else if (cos <= -0.25) {
          anchor = 'end'
          dx = '-3'
          dy = sin < -0.2 ? '2' : (sin > 0.2 ? '5' : '3')
        }
        return {
          key: item.key,
          label: item.label,
          anchor,
          dx,
          dy,
          x: (cx + labelR * cos).toFixed(1),
          y: (cy + labelR * sin).toFixed(1)
        }
      })
    }
  },
  methods: {
    async setRating (field, val) {
      if (field === 'star_rating') return

      const intVal = Math.round(Number(val) || 0)
      const payload = {}
      payload[field] = intVal
      this.$set(this.actor, field, intVal)

      // 有効項目の係数による加重平均から総合(star_rating)を自動算出（評価済み項目のみで重み再配分、小数第一位まで）
      const weights = (this.$store.state.actorList && this.$store.state.actorList.ratingWeights) || {}
      const enabled = this.ratingEnabled
      const subItems = [
        { key: 'rating_face', weight: Number(weights.face) || 0, enabled: enabled.face !== false },
        { key: 'rating_style', weight: Number(weights.style) || 0, enabled: enabled.style !== false },
        { key: 'rating_bust', weight: Number(weights.bust) || 0, enabled: enabled.bust !== false },
        { key: 'rating_vibe', weight: Number(weights.vibe) || 0, enabled: enabled.vibe !== false },
        { key: 'rating_preference', weight: Number(weights.preference) || 0, enabled: enabled.preference !== false },
        { key: 'rating_erotic', weight: Number(weights.erotic) || 0, enabled: enabled.erotic !== false }
      ]
      let weightedSum = 0
      let weightSum = 0
      let rawSum = 0
      let rawCount = 0
      subItems.forEach(item => {
        if (!item.enabled) return
        const v = Number(this.actor[item.key]) || 0
        if (v > 0) {
          rawSum += v
          rawCount++
          if (item.weight > 0) {
            weightedSum += v * item.weight
            weightSum += item.weight
          }
        }
      })
      let overall = 0
      if (weightSum > 0) {
        overall = Math.round((weightedSum / weightSum) * 10) / 10
      } else if (rawCount > 0) {
        overall = Math.round((rawSum / rawCount) * 10) / 10
      }
      this.$set(this.actor, 'star_rating', overall)

      const updatedActor = Object.assign({}, this.actor)
      updatedActor[field] = intVal
      updatedActor.star_rating = overall
      this.$store.commit('actorList/updateActor', updatedActor)
      this.$store.commit('overlay/updateActorCollectionActor', updatedActor)
      window.dispatchEvent(new CustomEvent('xbvr-actor-updated', { detail: updatedActor }))

      try {
        const saved = await ky.post(`/api_custom/actor/ratings/${this.actor.id}`, { json: payload }).json()
        if (saved && saved.id) {
          const synced = Object.assign({}, this.actor, {
            rating_face: saved.rating_face,
            rating_style: saved.rating_style,
            rating_bust: saved.rating_bust,
            rating_vibe: saved.rating_vibe,
            rating_preference: saved.rating_preference,
            rating_erotic: saved.rating_erotic,
            star_rating: saved.star_rating
          })
          this.$set(this.actor, 'star_rating', saved.star_rating)
          this.$store.commit('actorList/updateActor', synced)
          this.$store.commit('overlay/updateActorCollectionActor', synced)
          window.dispatchEvent(new CustomEvent('xbvr-actor-updated', { detail: synced }))
        }
      } catch (e) {
        console.error('Failed to save actor rating:', e)
        if (this.$buefy && this.$buefy.toast) {
          this.$buefy.toast.open({ message: '評価の保存に失敗しました', type: 'is-danger' })
        }
      }
    },
    async toggleGenre (tag) {
      const current = [...this.selectedGenres]
      const idx = current.indexOf(tag)
      if (idx >= 0) {
        current.splice(idx, 1)
      } else {
        current.push(tag)
      }

      const jsonStr = JSON.stringify(current)
      this.$set(this.actor, 'genre_tags', jsonStr)

      const updatedActor = Object.assign({}, this.actor)
      updatedActor.genre_tags = jsonStr
      this.$store.commit('actorList/updateActor', updatedActor)
      this.$store.commit('overlay/updateActorCollectionActor', updatedActor)
      window.dispatchEvent(new CustomEvent('xbvr-actor-updated', { detail: updatedActor }))

      try {
        await ky.post(`/api_custom/actor/genre_tags/${this.actor.id}`, {
          json: { genre_tags: current }
        }).json()
      } catch (e) {
        console.error('Failed to save actor genre tags:', e)
        if (this.$buefy && this.$buefy.toast) {
          this.$buefy.toast.open({ message: 'タグの保存に失敗しました', type: 'is-danger' })
        }
      }
    }
  }
}
</script>

<style scoped>
.actor-rating-genres {
  margin-top: 0.35rem;
}

.ratings-grid {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.is-compact .ratings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 0.25rem 0.75rem;
}

.is-grid-2x2 .ratings-box.has-radar {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.45rem 0.65rem;
  border-radius: 6px;
  background: #272a34;
  border: 1px solid #353945;
}

.is-grid-2x2 .ratings-grid {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(3, auto);
  grid-auto-flow: column;
  gap: 0.35rem 0.75rem;
}

.radar-chart-wrap {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.radar-chart-svg {
  width: 158px;
  height: 112px;
  display: block;
  overflow: visible;
}

.radar-grid-ring {
  fill: none;
  stroke: rgba(148, 163, 184, 0.22);
  stroke-width: 0.8;
}

.radar-grid-axis {
  stroke: rgba(148, 163, 184, 0.22);
  stroke-width: 0.8;
}

.radar-data-polygon {
  fill: url(#actorRadarFill);
  stroke: #34d399;
  stroke-width: 1.6;
  stroke-linejoin: round;
}

.radar-data-dot {
  fill: #6ee7b7;
}

.radar-axis-label {
  fill: #cbd5e1;
  font-size: 9px;
  font-weight: 600;
  user-select: none;
}

.is-grid-2x2 .reset-icon {
  opacity: 0;
  transition: opacity 0.15s ease;
}

.is-grid-2x2 .rating-row:hover .reset-icon {
  opacity: 0.75;
}

.rating-row-item {
  display: flex;
  flex-direction: column;
}

.bust-genre-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin-top: 0.2rem;
  padding-left: 3.1rem;
}

.genre-pill-btn.is-bust-sub {
  font-size: 0.7rem;
  padding: 1px 7px;
}

.rating-row {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.rating-label {
  font-weight: 600;
  font-size: 0.8rem;
  min-width: 4.5em;
}

.is-dark .rating-label,
.is-dark .genre-label {
  color: #d1d5db;
}

.is-dark ::v-deep .vue-star-rating-rating-text {
  color: #d1d5db;
  font-size: 0.78rem;
}

.is-dark .reset-icon {
  color: #9ca3af;
}

.reset-icon {
  cursor: pointer;
  opacity: 0.65;
}

.reset-icon:hover {
  opacity: 1;
}

.genre-tags-section {
  margin-top: 0.5rem;
}

.genre-label {
  font-weight: 600;
  font-size: 0.8rem;
  margin-bottom: 0.25rem;
}

.genre-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}

.genre-pill-btn {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
  border: 1px solid #d1d5db;
  background: #f5f5f5;
  color: #363636;
  transition: all 0.15s ease;
}

.genre-pill-btn.is-selected {
  background: #7957d5;
  border-color: #7957d5;
  color: #ffffff;
}

.is-dark .genre-pill-btn {
  background: #2c303a;
  border-color: #454a57;
  color: #d1d5db;
}

.is-dark .genre-pill-btn:hover {
  background: #383d4a;
  color: #ffffff;
}

.is-dark .genre-pill-btn.is-selected {
  background: #7957d5;
  border-color: #8b6ce0;
  color: #ffffff;
}
</style>
