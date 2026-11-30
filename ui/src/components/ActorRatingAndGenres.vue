<template>
  <div class="actor-rating-genres" :class="{ 'is-compact': compact, 'is-dark': dark, 'is-grid-2x2': grid2x2 }">
    <div class="ratings-grid">
      <div v-for="item in visibleRatingItems" :key="item.key" class="rating-row">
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
    </div>

    <div class="genre-tags-section">
      <div class="genre-buttons">
        <button
          v-for="tag in genreOptions"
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

const GENRE_OPTIONS = ['美少女', 'お姉さん', '人妻', '癒し', 'エロ', '爆乳', '美乳', '乳首', 'グラマー', '肉感', 'ハーフ', '欧米']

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
      ratingItems: [
        { key: 'rating_face', label: '顔' },
        { key: 'rating_bust', label: '胸' },
        { key: 'rating_style', label: 'スタイル' },
        { key: 'rating_vibe', label: '色気' },
        { key: 'rating_erotic', label: 'エロさ' },
        { key: 'rating_preference', label: '推し度' },
        { key: 'star_rating', label: '総合' }
      ]
    }
  },
  computed: {
    visibleRatingItems () {
      if (this.excludeOverall) {
        return this.ratingItems.filter(item => item.key !== 'star_rating')
      }
      return this.ratingItems
    },
    selectedGenres () {
      if (!this.actor || !this.actor.genre_tags) return []
      try {
        const parsed = JSON.parse(this.actor.genre_tags)
        return Array.isArray(parsed) ? parsed : []
      } catch (e) {
        return []
      }
    }
  },
  methods: {
    async setRating (field, val) {
      if (field === 'star_rating') return

      const intVal = Math.round(Number(val) || 0)
      const payload = {}
      payload[field] = intVal
      this.$set(this.actor, field, intVal)

      // 6項目の係数による加重平均から総合(star_rating)を自動算出（評価済み項目のみで重み再配分、小数第一位まで）
      const weights = (this.$store.state.actorList && this.$store.state.actorList.ratingWeights) || {}
      const subItems = [
        { key: 'rating_face', weight: Number(weights.face) || 0 },
        { key: 'rating_style', weight: Number(weights.style) || 0 },
        { key: 'rating_bust', weight: Number(weights.bust) || 0 },
        { key: 'rating_vibe', weight: Number(weights.vibe) || 0 },
        { key: 'rating_preference', weight: Number(weights.preference) || 0 },
        { key: 'rating_erotic', weight: Number(weights.erotic) || 0 }
      ]
      let weightedSum = 0
      let weightSum = 0
      let rawSum = 0
      let rawCount = 0
      subItems.forEach(item => {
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

.is-grid-2x2 .ratings-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.35rem 0.75rem;
  padding: 0.45rem 0.65rem;
  border-radius: 6px;
  background: #272a34;
  border: 1px solid #353945;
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
