<template>
  <div v-if="active" class="modal is-active merge-modal-root">
    <div class="modal-background" @click="close"></div>
    <div class="modal-card merge-modal-card">
      <header class="modal-card-head merge-modal-head">
        <div class="merge-modal-title-wrap">
          <b-icon pack="mdi" icon="account-convert" size="is-small" class="merge-title-icon" />
          <p class="modal-card-title merge-modal-title">女優の統合（マージ）</p>
        </div>
        <button type="button" class="delete" aria-label="close" :disabled="merging" @click="close"></button>
      </header>

      <section class="modal-card-body merge-modal-body">
        <div class="merge-guide-banner">
          統合元（右側）の出演シーン・画像・タグ・外部リンク・未設定プロフィールを統合先（左側）へ引き継ぎ、統合元の重複レコードを削除します。動画ファイルやシーン自体は削除されません。
        </div>

        <div class="merge-panes">
          <!-- 左ペイン: 統合先（残す女優） -->
          <div class="merge-pane is-target">
            <div class="merge-pane-header">
              <span class="merge-pane-badge is-target">残す</span>
              <span class="merge-pane-title">統合先（メインの女優）</span>
            </div>

            <div class="merge-search-box">
              <b-icon pack="mdi" icon="magnify" size="is-small" class="merge-search-icon" />
              <input
                v-model="targetQuery"
                type="text"
                class="merge-search-input"
                placeholder="名前・フリガナ・別名で検索..."
                :disabled="merging"
                @input="scheduleTargetSearch"
              />
              <button
                v-if="targetQuery"
                type="button"
                class="merge-search-clear"
                @click="targetQuery = ''; fetchTargetCandidates()"
              >
                &times;
              </button>
            </div>

            <!-- 選択中の統合先 -->
            <div v-if="targetActor" class="merge-selected-card is-target">
              <img
                v-if="getThumbUrl(targetActor)"
                :src="getThumbUrl(targetActor)"
                class="merge-actor-thumb"
                alt=""
              />
              <div v-else class="merge-actor-thumb is-empty">
                <b-icon pack="mdi" icon="account" size="is-small" />
              </div>
              <div class="merge-actor-info">
                <div class="merge-actor-name">{{ targetActor.name }}</div>
                <div v-if="targetActor.furigana" class="merge-actor-sub">{{ targetActor.furigana }}</div>
                <div class="merge-actor-meta">
                  <span>{{ targetActor.count || 0 }}作品</span>
                  <span v-if="targetActor.avail_count > 0">(保有 {{ targetActor.avail_count }})</span>
                  <span v-if="targetActor.cup_size" class="merge-cup-tag">{{ targetActor.cup_size }}</span>
                  <span v-if="targetActor.star_rating > 0" class="merge-star-tag">★{{ targetActor.star_rating }}</span>
                </div>
              </div>
              <button
                type="button"
                class="merge-remove-btn"
                title="選択解除"
                :disabled="merging"
                @click="targetActor = null"
              >
                &times;
              </button>
            </div>
            <div v-else class="merge-empty-slot">
              下の候補から統合先の女優を選択してください
            </div>

            <!-- 候補リスト -->
            <div class="merge-candidate-list">
              <div v-if="targetLoading" class="merge-list-status">検索中...</div>
              <div v-else-if="filteredTargetCandidates.length === 0" class="merge-list-status">候補が見つかりません</div>
              <button
                v-for="cand in filteredTargetCandidates"
                :key="`tgt-${cand.id}`"
                type="button"
                class="merge-candidate-row"
                :class="{ 'is-selected': targetActor && targetActor.id === cand.id }"
                :disabled="merging"
                @click="selectTarget(cand)"
              >
                <img
                  v-if="getThumbUrl(cand)"
                  :src="getThumbUrl(cand)"
                  class="merge-cand-thumb"
                  alt=""
                />
                <div v-else class="merge-cand-thumb is-empty">
                  <b-icon pack="mdi" icon="account" size="is-small" />
                </div>
                <div class="merge-cand-body">
                  <div class="merge-cand-name">{{ cand.name }}</div>
                  <div class="merge-cand-meta">
                    <span v-if="cand.furigana">{{ cand.furigana }}</span>
                    <span>{{ cand.count || 0 }}作品</span>
                    <span v-if="cand.cup_size">{{ cand.cup_size }}カップ</span>
                  </div>
                </div>
              </button>
            </div>
          </div>

          <!-- 中央: 入れ替え矢印 -->
          <div class="merge-center-col">
            <div class="merge-arrow-icon" title="右から左へ統合">
              <b-icon pack="mdi" icon="arrow-left-bold" />
            </div>
            <button
              type="button"
              class="merge-swap-btn"
              :disabled="merging || !targetActor || sourceActors.length !== 1"
              title="統合先と統合元を入れ替え（統合元が1名のとき有効）"
              @click="swapTargetAndSource"
            >
              <b-icon pack="mdi" icon="swap-horizontal" size="is-small" />
              <span>入替</span>
            </button>
          </div>

          <!-- 右ペイン: 統合元（吸収して削除する女優・複数可） -->
          <div class="merge-pane is-source">
            <div class="merge-pane-header">
              <span class="merge-pane-badge is-source">吸収・削除</span>
              <span class="merge-pane-title">統合元（複数選択可）</span>
              <span v-if="sourceActors.length > 0" class="merge-pane-count">{{ sourceActors.length }}名選択中</span>
            </div>

            <div class="merge-search-box">
              <b-icon pack="mdi" icon="magnify" size="is-small" class="merge-search-icon" />
              <input
                v-model="sourceQuery"
                type="text"
                class="merge-search-input"
                placeholder="統合したい別名義・重複女優を検索..."
                :disabled="merging"
                @input="scheduleSourceSearch"
              />
              <button
                v-if="sourceQuery"
                type="button"
                class="merge-search-clear"
                @click="sourceQuery = ''; fetchSourceCandidates()"
              >
                &times;
              </button>
            </div>

            <!-- 選択中の統合元リスト -->
            <div v-if="sourceActors.length > 0" class="merge-selected-sources">
              <div
                v-for="src in sourceActors"
                :key="`sel-src-${src.id}`"
                class="merge-selected-card is-source"
              >
                <img
                  v-if="getThumbUrl(src)"
                  :src="getThumbUrl(src)"
                  class="merge-actor-thumb"
                  alt=""
                />
                <div v-else class="merge-actor-thumb is-empty">
                  <b-icon pack="mdi" icon="account" size="is-small" />
                </div>
                <div class="merge-actor-info">
                  <div class="merge-actor-name">{{ src.name }}</div>
                  <div v-if="src.furigana" class="merge-actor-sub">{{ src.furigana }}</div>
                  <div class="merge-actor-meta">
                    <span>{{ src.count || 0 }}作品</span>
                    <span v-if="src.cup_size" class="merge-cup-tag">{{ src.cup_size }}</span>
                    <span v-if="src.star_rating > 0" class="merge-star-tag">★{{ src.star_rating }}</span>
                  </div>
                </div>
                <button
                  type="button"
                  class="merge-remove-btn"
                  title="リストから外す"
                  :disabled="merging"
                  @click="removeSource(src.id)"
                >
                  &times;
                </button>
              </div>
            </div>
            <div v-else class="merge-empty-slot">
              下の候補から統合元の女優を1名以上選択してください
            </div>

            <!-- 候補リスト -->
            <div class="merge-candidate-list">
              <div v-if="sourceLoading" class="merge-list-status">検索中...</div>
              <div v-else-if="filteredSourceCandidates.length === 0" class="merge-list-status">候補が見つかりません</div>
              <button
                v-for="cand in filteredSourceCandidates"
                :key="`src-${cand.id}`"
                type="button"
                class="merge-candidate-row"
                :disabled="merging"
                @click="addSource(cand)"
              >
                <img
                  v-if="getThumbUrl(cand)"
                  :src="getThumbUrl(cand)"
                  class="merge-cand-thumb"
                  alt=""
                />
                <div v-else class="merge-cand-thumb is-empty">
                  <b-icon pack="mdi" icon="account" size="is-small" />
                </div>
                <div class="merge-cand-body">
                  <div class="merge-cand-name">{{ cand.name }}</div>
                  <div class="merge-cand-meta">
                    <span v-if="cand.furigana">{{ cand.furigana }}</span>
                    <span>{{ cand.count || 0 }}作品</span>
                    <span v-if="cand.cup_size">{{ cand.cup_size }}カップ</span>
                  </div>
                </div>
                <span class="merge-add-plus">+ 追加</span>
              </button>
            </div>
          </div>
        </div>

        <!-- オプション & プレビュー -->
        <div class="merge-footer-options">
          <label class="merge-checkbox-label">
            <input type="checkbox" v-model="addNameToAlias" :disabled="merging" />
            <span>統合元の女優名を統合先の「別名（Aliases）」に追加する</span>
          </label>

          <div v-if="canMerge" class="merge-preview-box">
            <div class="merge-preview-line">
              <strong>{{ sourceActors.map(a => a.name).join('、') }}</strong>
              を
              <strong class="is-highlight">{{ targetActor.name }}</strong>
              へ統合します（統合元の {{ sourceActors.length }} 件の女優レコードは削除されます）。
            </div>
          </div>
        </div>
      </section>

      <footer class="modal-card-foot merge-modal-foot">
        <button type="button" class="button is-dark" :disabled="merging" @click="close">
          キャンセル
        </button>
        <button
          type="button"
          class="button is-primary merge-submit-btn"
          :class="{ 'is-loading': merging }"
          :disabled="!canMerge || merging"
          @click="executeMerge"
        >
          <b-icon pack="mdi" icon="account-convert" size="is-small" />
          <span>統合を実行する</span>
        </button>
      </footer>
    </div>
  </div>
</template>

<script>
import ky from 'ky'

export default {
  name: 'MergeActorsModal',
  props: {
    active: {
      type: Boolean,
      default: false
    },
    initialTarget: {
      type: Object,
      default: null
    }
  },
  data () {
    return {
      targetActor: null,
      sourceActors: [],
      targetQuery: '',
      sourceQuery: '',
      targetCandidates: [],
      sourceCandidates: [],
      targetLoading: false,
      sourceLoading: false,
      targetTimer: null,
      sourceTimer: null,
      addNameToAlias: true,
      merging: false
    }
  },
  computed: {
    canMerge () {
      return !!(this.targetActor && this.targetActor.id && this.sourceActors.length > 0)
    },
    filteredTargetCandidates () {
      const srcIds = new Set(this.sourceActors.map(a => a.id))
      return this.targetCandidates.filter(c => !srcIds.has(c.id))
    },
    filteredSourceCandidates () {
      const targetId = this.targetActor ? this.targetActor.id : null
      const srcIds = new Set(this.sourceActors.map(a => a.id))
      return this.sourceCandidates.filter(c => c.id !== targetId && !srcIds.has(c.id))
    }
  },
  watch: {
    active (val) {
      if (val) {
        this.resetState()
        this.fetchTargetCandidates()
        this.fetchSourceCandidates()
      }
    }
  },
  beforeDestroy () {
    if (this.targetTimer) clearTimeout(this.targetTimer)
    if (this.sourceTimer) clearTimeout(this.sourceTimer)
  },
  methods: {
    resetState () {
      this.targetActor = this.initialTarget ? Object.assign({}, this.initialTarget) : null
      this.sourceActors = []
      this.targetQuery = ''
      this.sourceQuery = ''
      this.addNameToAlias = true
      this.merging = false
    },
    getThumbUrl (actor) {
      if (!actor) return ''
      const u = actor.face_image_url || actor.image_url || ''
      if (!u) return ''
      if (u.startsWith('http')) {
        return '/img/120x/' + u.replace('://', ':/')
      }
      return u
    },
    scheduleTargetSearch () {
      if (this.targetTimer) clearTimeout(this.targetTimer)
      this.targetTimer = setTimeout(() => {
        this.fetchTargetCandidates()
      }, 180)
    },
    scheduleSourceSearch () {
      if (this.sourceTimer) clearTimeout(this.sourceTimer)
      this.sourceTimer = setTimeout(() => {
        this.fetchSourceCandidates()
      }, 180)
    },
    async fetchTargetCandidates () {
      this.targetLoading = true
      try {
        const res = await ky.get('/api_custom/actor/search', {
          searchParams: { q: this.targetQuery.trim(), limit: 25 }
        }).json()
        this.targetCandidates = Array.isArray(res.actors) ? res.actors : []
      } catch (err) {
        console.error('Failed to search target actors:', err)
      } finally {
        this.targetLoading = false
      }
    },
    async fetchSourceCandidates () {
      this.sourceLoading = true
      try {
        const res = await ky.get('/api_custom/actor/search', {
          searchParams: { q: this.sourceQuery.trim(), limit: 25 }
        }).json()
        this.sourceCandidates = Array.isArray(res.actors) ? res.actors : []
      } catch (err) {
        console.error('Failed to search source actors:', err)
      } finally {
        this.sourceLoading = false
      }
    },
    selectTarget (actor) {
      this.targetActor = actor
      this.sourceActors = this.sourceActors.filter(a => a.id !== actor.id)
    },
    addSource (actor) {
      if (this.targetActor && this.targetActor.id === actor.id) return
      if (this.sourceActors.some(a => a.id === actor.id)) return
      this.sourceActors.push(actor)
    },
    removeSource (id) {
      this.sourceActors = this.sourceActors.filter(a => a.id !== id)
    },
    swapTargetAndSource () {
      if (!this.targetActor || this.sourceActors.length !== 1) return
      const prevTarget = this.targetActor
      const prevSource = this.sourceActors[0]
      this.targetActor = prevSource
      this.sourceActors = [prevTarget]
    },
    close () {
      if (this.merging) return
      this.$emit('close')
    },
    async executeMerge () {
      if (!this.canMerge || this.merging) return
      this.merging = true
      try {
        const res = await ky.post('/api_custom/actor/merge', {
          json: {
            target_id: this.targetActor.id,
            source_ids: this.sourceActors.map(a => a.id),
            add_name_to_alias: this.addNameToAlias
          }
        }).json()

        const moved = res.moved_scenes || 0
        const count = res.merged_count || this.sourceActors.length
        this.$buefy.toast.open({
          message: `「${this.targetActor.name}」へ ${count} 名を統合しました（移行シーン: ${moved}件）`,
          type: 'is-success',
          duration: 4000
        })

        this.$emit('merged', res)
        this.$emit('close')
      } catch (err) {
        console.error('Failed to merge actors:', err)
        this.$buefy.toast.open({
          message: '女優の統合に失敗しました',
          type: 'is-danger',
          duration: 4000
        })
      } finally {
        this.merging = false
      }
    }
  }
}
</script>

<style scoped>
.merge-modal-root {
  z-index: 60;
}

.merge-modal-card {
  width: min(980px, 94vw);
  max-height: 90vh;
  background: #131d27;
  border: 1px solid #293b4f;
  border-radius: 12px;
  overflow: hidden;
  color: #e6eef7;
}

.merge-modal-head {
  background: #182532;
  border-bottom: 1px solid #26384b;
  padding: 0.9rem 1.2rem;
}

.merge-modal-title-wrap {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.merge-title-icon {
  color: #38bdf8;
}

.merge-modal-title {
  color: #f3f7fb;
  font-size: 1.05rem;
  font-weight: 700;
  margin: 0;
}

.merge-modal-body {
  background: #101820;
  padding: 1rem 1.2rem;
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  overflow-y: auto;
}

.merge-guide-banner {
  background: rgba(56, 189, 248, 0.1);
  border: 1px solid rgba(56, 189, 248, 0.28);
  border-radius: 8px;
  padding: 0.6rem 0.85rem;
  font-size: 0.8rem;
  color: #cde8f9;
  line-height: 1.45;
}

.merge-panes {
  display: grid;
  grid-template-columns: 1fr 64px 1fr;
  gap: 0.75rem;
  align-items: stretch;
}

.merge-pane {
  background: #15202b;
  border: 1px solid #26384b;
  border-radius: 10px;
  padding: 0.8rem;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  min-width: 0;
}

.merge-pane.is-target {
  border-color: rgba(0, 168, 225, 0.45);
}

.merge-pane.is-source {
  border-color: rgba(244, 63, 94, 0.4);
}

.merge-pane-header {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.merge-pane-badge {
  font-size: 0.68rem;
  font-weight: 800;
  padding: 0.14rem 0.45rem;
  border-radius: 4px;
}

.merge-pane-badge.is-target {
  background: rgba(0, 168, 225, 0.18);
  color: #54c6f5;
}

.merge-pane-badge.is-source {
  background: rgba(244, 63, 94, 0.18);
  color: #fda4af;
}

.merge-pane-title {
  font-size: 0.88rem;
  font-weight: 700;
  color: #f1f6fb;
}

.merge-pane-count {
  margin-left: auto;
  font-size: 0.74rem;
  color: #fda4af;
  font-weight: 700;
}

.merge-search-box {
  position: relative;
  display: flex;
  align-items: center;
}

.merge-search-icon {
  position: absolute;
  left: 8px;
  color: #7c94ad;
  pointer-events: none;
}

.merge-search-input {
  width: 100%;
  background: #0d141c;
  border: 1px solid #2b3f54;
  border-radius: 6px;
  color: #e6eef7;
  padding: 0.42rem 1.8rem 0.42rem 1.9rem;
  font-size: 0.82rem;
  outline: none;
}

.merge-search-input:focus {
  border-color: #00a8e1;
}

.merge-search-clear {
  position: absolute;
  right: 6px;
  background: transparent;
  border: none;
  color: #8ba3bc;
  font-size: 1rem;
  cursor: pointer;
}

.merge-selected-sources {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  max-height: 156px;
  overflow-y: auto;
}

.merge-selected-card {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.5rem 0.6rem;
  border-radius: 8px;
  background: #1b2a38;
  border: 1px solid #354d66;
}

.merge-selected-card.is-target {
  border-color: #00a8e1;
  background: rgba(0, 168, 225, 0.12);
}

.merge-selected-card.is-source {
  border-color: rgba(244, 63, 94, 0.55);
  background: rgba(244, 63, 94, 0.1);
}

.merge-actor-thumb {
  width: 44px;
  height: 54px;
  object-fit: cover;
  border-radius: 6px;
  flex-shrink: 0;
  background: #0d141c;
}

.merge-actor-thumb.is-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #64748b;
}

.merge-actor-info {
  flex: 1;
  min-width: 0;
}

.merge-actor-name {
  font-size: 0.88rem;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.merge-actor-sub {
  font-size: 0.72rem;
  color: #9cb3c9;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.merge-actor-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  font-size: 0.72rem;
  color: #a9bfd4;
  margin-top: 2px;
}

.merge-cup-tag {
  background: rgba(192, 132, 252, 0.18);
  color: #e9d5ff;
  border-radius: 4px;
  padding: 0 4px;
  font-weight: 700;
}

.merge-star-tag {
  color: #f5c518;
  font-weight: 700;
}

.merge-remove-btn {
  background: transparent;
  border: none;
  color: #9cb3c9;
  font-size: 1.15rem;
  cursor: pointer;
  padding: 0 4px;
}

.merge-remove-btn:hover {
  color: #ffffff;
}

.merge-empty-slot {
  border: 1px dashed #2e4358;
  border-radius: 8px;
  padding: 0.9rem 0.6rem;
  text-align: center;
  font-size: 0.78rem;
  color: #7c94ad;
}

.merge-candidate-list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  height: 220px;
  overflow-y: auto;
  padding-right: 2px;
}

.merge-list-status {
  text-align: center;
  padding: 1.5rem 0.5rem;
  font-size: 0.78rem;
  color: #7c94ad;
}

.merge-candidate-row {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  width: 100%;
  background: #0e161f;
  border: 1px solid #223244;
  border-radius: 6px;
  padding: 0.35rem 0.5rem;
  text-align: left;
  color: inherit;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.merge-candidate-row:hover {
  background: #1a2837;
  border-color: #3a546f;
}

.merge-candidate-row.is-selected {
  border-color: #00a8e1;
  background: rgba(0, 168, 225, 0.14);
}

.merge-cand-thumb {
  width: 30px;
  height: 36px;
  object-fit: cover;
  border-radius: 4px;
  flex-shrink: 0;
  background: #16222f;
}

.merge-cand-thumb.is-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #64748b;
}

.merge-cand-body {
  flex: 1;
  min-width: 0;
}

.merge-cand-name {
  font-size: 0.82rem;
  font-weight: 600;
  color: #e6eef7;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.merge-cand-meta {
  display: flex;
  gap: 0.45rem;
  font-size: 0.7rem;
  color: #829ab3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.merge-add-plus {
  font-size: 0.72rem;
  font-weight: 700;
  color: #54c6f5;
  flex-shrink: 0;
}

.merge-center-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.65rem;
}

.merge-arrow-icon {
  color: #54c6f5;
  font-size: 1.4rem;
}

.merge-swap-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  background: #1b2836;
  border: 1px solid #30455a;
  border-radius: 8px;
  color: #cbd8e6;
  padding: 0.35rem 0.5rem;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.merge-swap-btn:hover:not(:disabled) {
  background: #25384b;
  border-color: #00a8e1;
  color: #ffffff;
}

.merge-swap-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.merge-footer-options {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.merge-checkbox-label {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.82rem;
  color: #d6e3f0;
  cursor: pointer;
}

.merge-checkbox-label input {
  accent-color: #00a8e1;
  width: 15px;
  height: 15px;
}

.merge-preview-box {
  background: rgba(244, 63, 94, 0.1);
  border: 1px solid rgba(244, 63, 94, 0.35);
  border-radius: 8px;
  padding: 0.65rem 0.85rem;
  font-size: 0.82rem;
  color: #fecdd3;
}

.merge-preview-box strong {
  color: #ffffff;
}

.merge-preview-box strong.is-highlight {
  color: #54c6f5;
}

.merge-modal-foot {
  background: #182532;
  border-top: 1px solid #26384b;
  justify-content: flex-end;
  gap: 0.5rem;
  padding: 0.8rem 1.2rem;
}

.merge-submit-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-weight: 700;
}

@media (max-width: 768px) {
  .merge-panes {
    grid-template-columns: 1fr;
  }
  .merge-center-col {
    flex-direction: row;
  }
}
</style>
