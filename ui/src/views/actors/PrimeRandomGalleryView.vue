<template>
  <div class="random-gallery-wrap">
    <div class="random-gallery-toolbar">
      <div class="random-gallery-title-group">
        <span class="random-gallery-title">ランダムギャラリー</span>
        <span class="random-gallery-count">{{ items.length }} / {{ total }} 人</span>
      </div>

      <div class="random-gallery-controls">
        <div class="rg-control-group">
          <span class="rg-control-label">列数</span>
          <button
            v-for="c in columnOptions"
            :key="`col-${c}`"
            type="button"
            class="rg-chip-btn"
            :class="{ 'is-active': columns === c }"
            @click="columns = c"
          >
            {{ c }}
          </button>
        </div>

        <div class="rg-control-group">
          <span class="rg-control-label">表示数</span>
          <button
            v-for="opt in limitOptions"
            :key="`lim-${opt.value}`"
            type="button"
            class="rg-chip-btn"
            :class="{ 'is-active': limit === opt.value }"
            @click="changeLimit(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>

        <button
          type="button"
          class="rg-shuffle-btn"
          :disabled="loading"
          @click="loadGallery"
        >
          <b-icon pack="mdi" :icon="loading ? 'loading' : 'shuffle-variant'" :custom-class="loading ? 'mdi-spin' : ''" size="is-small" />
          <span>シャッフル</span>
        </button>
      </div>
    </div>

    <div v-if="loading && items.length === 0" class="rg-state-box">
      <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-medium" />
      <span>画像を読み込み中...</span>
    </div>

    <div v-else-if="items.length === 0" class="rg-state-box">
      <span>表示できる女優画像がありません</span>
    </div>

    <div
      v-else
      class="masonry-grid"
      :style="{ columnCount: columns }"
    >
      <div
        v-for="item in items"
        :key="`rg-${item.actor.id}`"
        class="masonry-card"
        @click="openActor(item.actor)"
      >
        <img
          :src="formatImageURL(item.image_url)"
          :alt="item.actor.name"
          class="masonry-img"
          loading="lazy"
          decoding="async"
          @error="onImageError($event, item)"
        />
        <div class="masonry-overlay">
          <div class="masonry-name">{{ item.actor.name }}</div>
          <div class="masonry-meta">
            <span v-if="item.actor.cup_size" class="masonry-badge is-cup">{{ item.actor.cup_size }}</span>
            <span v-if="item.actor.star_rating > 0" class="masonry-badge is-rating">
              ★ {{ Number(item.actor.star_rating).toFixed(1) }}
            </span>
            <span
              v-for="b in getActorBustTags(item.actor)"
              :key="`rg-bust-${item.actor.id}-${b.tag}`"
              class="prime-bust-badge"
              :class="b.cls"
              :title="b.tag"
            >
              <b-icon pack="mdi" :icon="b.icon" size="is-small" />
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import ky from 'ky'

export default {
  name: 'PrimeRandomGalleryView',
  data () {
    return {
      loading: false,
      items: [],
      total: 0,
      columns: 5,
      limit: 60,
      columnOptions: [3, 4, 5, 6],
      limitOptions: [
        { value: 40, label: '40' },
        { value: 60, label: '60' },
        { value: 100, label: '100' },
        { value: 0, label: '全件' }
      ],
      reloadTimer: null,
      fetchSeq: 0
    }
  },
  computed: {
    filtersSignature () {
      const f = Object.assign({}, (this.$store.state.actorList && this.$store.state.actorList.filters) || {})
      delete f.cardSize
      delete f.sort
      delete f.jumpTo
      return JSON.stringify(f)
    }
  },
  watch: {
    filtersSignature () {
      if (this.reloadTimer) {
        clearTimeout(this.reloadTimer)
      }
      this.reloadTimer = setTimeout(() => {
        this.reloadTimer = null
        this.loadGallery()
      }, 150)
    }
  },
  beforeDestroy () {
    if (this.reloadTimer) {
      clearTimeout(this.reloadTimer)
      this.reloadTimer = null
    }
  },
  mounted () {
    this.loadGallery()
  },
  methods: {
    getActorBustTags (actor) {
      if (!actor || !actor.genre_tags) return []
      let tags = []
      try {
        const parsed = typeof actor.genre_tags === 'string'
          ? JSON.parse(actor.genre_tags)
          : actor.genre_tags
        if (Array.isArray(parsed)) tags = parsed
      } catch (e) {
        return []
      }
      const defs = [
        { tag: '爆乳', icon: 'fire', cls: 'is-bust-bakunyu' },
        { tag: '美乳', icon: 'creation', cls: 'is-bust-binyu' },
        { tag: 'やわ乳', icon: 'leaf', cls: 'is-bust-yawanyu' },
        { tag: '乳首', icon: 'circle-outline', cls: 'is-bust-chikubi' },
        { tag: '美乳輪', icon: 'circle-double', cls: 'is-bust-binyurin' }
      ]
      return defs.filter(d => tags.includes(d.tag))
    },
    formatImageURL (u) {
      if (!u) return '/ui/images/blank_female_profile.png'
      if (u.startsWith('http')) {
        return '/img/700x/' + u.replace('://', ':/')
      }
      return u
    },
    onImageError (ev, item) {
      const fallback = this.formatImageURL(item && item.actor && item.actor.image_url)
      if (ev.target && ev.target.src && fallback && !ev.target.dataset.retried && fallback !== ev.target.src) {
        ev.target.dataset.retried = '1'
        ev.target.src = fallback
      }
    },
    changeLimit (val) {
      if (this.limit === val) return
      this.limit = val
      this.loadGallery()
    },
    async loadGallery () {
      const seq = ++this.fetchSeq
      this.loading = true
      try {
        const filters = Object.assign({}, (this.$store.state.actorList && this.$store.state.actorList.filters) || {})
        delete filters.cardSize
        delete filters.jumpTo
        const res = await ky.post('/api_custom/actor/random_gallery', {
          searchParams: { limit: this.limit },
          json: filters,
          timeout: 30000
        }).json()
        if (seq !== this.fetchSeq) return
        this.items = res && Array.isArray(res.items) ? res.items : []
        this.total = res && typeof res.total === 'number' ? res.total : this.items.length
      } catch (e) {
        if (seq !== this.fetchSeq) return
        this.$buefy.toast.open({
          message: 'ランダムギャラリーの取得に失敗しました',
          type: 'is-danger',
          duration: 3000
        })
      } finally {
        if (seq === this.fetchSeq) {
          this.loading = false
        }
      }
    },
    openActor (actor) {
      if (!actor) return
      const snapshot = this.items.map(it => it.actor).filter(Boolean)
      this.$store.commit('overlay/showActorCollection', {
        actor: actor,
        actors: snapshot
      })
    }
  }
}
</script>

<style scoped>
.random-gallery-wrap {
  padding: 0.25rem 0 2rem;
}

.random-gallery-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
  padding: 0.65rem 0.9rem;
  margin-bottom: 1rem;
  background: #171b24;
  border: 1px solid #2b3140;
  border-radius: 10px;
}

.random-gallery-title-group {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}

.random-gallery-title {
  font-size: 1rem;
  font-weight: 700;
  color: #f1f5f9;
}

.random-gallery-count {
  font-size: 0.78rem;
  padding: 0.15rem 0.55rem;
  border-radius: 999px;
  background: rgba(99, 102, 241, 0.18);
  color: #c7d2fe;
}

.random-gallery-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.rg-control-group {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.rg-control-label {
  font-size: 0.75rem;
  color: #94a3b8;
  margin-right: 0.2rem;
}

.rg-chip-btn {
  padding: 0.22rem 0.55rem;
  font-size: 0.76rem;
  font-weight: 600;
  color: #cbd5e1;
  background: #232836;
  border: 1px solid #353c4f;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.rg-chip-btn:hover {
  background: #2e3547;
  color: #ffffff;
}

.rg-chip-btn.is-active {
  background: #6366f1;
  border-color: #818cf8;
  color: #ffffff;
}

.rg-shuffle-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.32rem 0.8rem;
  font-size: 0.8rem;
  font-weight: 600;
  color: #ffffff;
  background: #2563eb;
  border: 1px solid #3b82f6;
  border-radius: 7px;
  cursor: pointer;
  transition: background 0.15s ease, opacity 0.15s ease;
}

.rg-shuffle-btn:hover:not(:disabled) {
  background: #1d4ed8;
}

.rg-shuffle-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

.rg-state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  min-height: 220px;
  color: #94a3b8;
  font-size: 0.92rem;
}

.masonry-grid {
  column-gap: 12px;
  width: 100%;
}

.masonry-card {
  position: relative;
  display: block;
  width: 100%;
  margin-bottom: 12px;
  break-inside: avoid;
  border-radius: 10px;
  overflow: hidden;
  background: #151922;
  border: 1px solid rgba(148, 163, 184, 0.14);
  cursor: pointer;
  transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
}

.masonry-card:hover {
  transform: translateY(-2px);
  border-color: rgba(129, 140, 248, 0.65);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.38);
}

.masonry-img {
  display: block;
  width: 100%;
  height: auto;
  background: #151922;
}

.masonry-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 1.6rem 0.65rem 0.55rem;
  background: linear-gradient(to top, rgba(10, 12, 18, 0.9) 0%, rgba(10, 12, 18, 0.45) 55%, rgba(10, 12, 18, 0) 100%);
  opacity: 0;
  transition: opacity 0.18s ease;
}

.masonry-card:hover .masonry-overlay {
  opacity: 1;
}

.masonry-name {
  font-size: 0.85rem;
  font-weight: 700;
  color: #f8fafc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.masonry-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.3rem;
  margin-top: 0.2rem;
}

.masonry-badge {
  font-size: 0.7rem;
  font-weight: 700;
  padding: 0.08rem 0.4rem;
  border-radius: 999px;
}

.masonry-badge.is-cup {
  background: rgba(236, 72, 153, 0.85);
  color: #ffffff;
}

.masonry-badge.is-rating {
  background: rgba(245, 158, 11, 0.9);
  color: #111827;
}

.prime-bust-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  color: #ffffff;
}

.prime-bust-badge .icon {
  width: 14px;
  height: 14px;
}

.prime-bust-badge.is-bust-bakunyu {
  background: rgba(225, 75, 106, 0.92);
}

.prime-bust-badge.is-bust-binyu {
  background: rgba(217, 75, 140, 0.92);
}

.prime-bust-badge.is-bust-yawanyu {
  background: rgba(142, 91, 214, 0.92);
}

.prime-bust-badge.is-bust-chikubi {
  background: rgba(99, 71, 199, 0.92);
}

.prime-bust-badge.is-bust-binyurin {
  background: rgba(184, 75, 199, 0.92);
}

@media (max-width: 1200px) {
  .masonry-grid {
    column-count: 4 !important;
  }
}

@media (max-width: 900px) {
  .masonry-grid {
    column-count: 3 !important;
  }
}

@media (max-width: 600px) {
  .masonry-grid {
    column-count: 2 !important;
  }
}
</style>
