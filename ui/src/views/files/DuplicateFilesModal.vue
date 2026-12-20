<template>
  <div v-if="active" class="modal is-active dup-modal-root">
    <div class="modal-background" @click="close"></div>
    <div class="modal-card dup-modal-card">
      <header class="modal-card-head">
        <div class="dup-head-left">
          <p class="modal-card-title">重複ファイル検出</p>
          <span v-if="!loading" class="tag is-info is-light">
            検査対象: {{ totalScanned }} 件
          </span>
          <span v-if="!loading" class="tag is-warning is-light">
            重複グループ: {{ groups.length }} 件
          </span>
          <span v-if="!loading && selectedIds.length > 0" class="tag is-danger is-light">
            削除選択: {{ selectedIds.length }} 件（{{ prettyBytes(selectedBytes) }} 解放）
          </span>
        </div>
        <button class="delete" aria-label="close" :disabled="deleting" @click="close"></button>
      </header>

      <section class="modal-card-body dup-modal-body">
        <!-- ツールバー -->
        <div class="dup-toolbar box">
          <div class="dup-toolbar-left">
            <div class="buttons has-addons mb-0">
              <button
                type="button"
                class="button is-small"
                :class="confidenceFilter === 'all' ? 'is-info is-selected' : ''"
                @click="confidenceFilter = 'all'"
              >
                すべて ({{ groups.length }})
              </button>
              <button
                type="button"
                class="button is-small"
                :class="confidenceFilter === 'high' ? 'is-danger is-selected' : ''"
                @click="confidenceFilter = 'high'"
              >
                確度: 高 ({{ highConfidenceCount }})
              </button>
              <button
                type="button"
                class="button is-small"
                :class="confidenceFilter === 'medium' ? 'is-warning is-selected' : ''"
                @click="confidenceFilter = 'medium'"
              >
                確度: 中 ({{ mediumConfidenceCount }})
              </button>
            </div>

            <b-checkbox v-model="includeNonVideo" size="is-small" :disabled="loading || deleting" @input="loadDuplicates">
              動画以外も対象にする
            </b-checkbox>
          </div>

          <div class="dup-toolbar-right">
            <b-button
              size="is-small"
              type="is-warning is-light"
              icon-pack="mdi"
              icon-left="auto-fix"
              :disabled="loading || deleting || filteredGroups.length === 0"
              @click="selectSuggested"
            >
              削除推奨を全選択
            </b-button>
            <b-button
              size="is-small"
              type="is-light"
              :disabled="loading || deleting || selectedIds.length === 0"
              @click="clearSelection"
            >
              選択解除
            </b-button>
            <b-button
              size="is-small"
              type="is-info is-light"
              icon-pack="mdi"
              icon-left="refresh"
              :loading="loading"
              :disabled="deleting"
              @click="loadDuplicates"
            >
              再スキャン
            </b-button>
          </div>
        </div>

        <!-- ローディング / 0件 -->
        <div v-if="loading" class="dup-state-box">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-medium" />
          <p class="mt-2">ファイルサイズ・再生時間・品番から重複ファイルを検査中...</p>
        </div>

        <div v-else-if="filteredGroups.length === 0" class="dup-state-box has-text-grey">
          <b-icon pack="mdi" icon="check-circle-outline" size="is-large" type="is-success" />
          <p class="mt-2 is-size-6">重複ファイルは検出されませんでした。</p>
        </div>

        <!-- 2ペイン本体: 左=重複グループ一覧 / 右=インライン動画プレビュー -->
        <div v-else class="dup-split-layout">
          <!-- 左ペイン: 重複グループ一覧 -->
          <div ref="groupsScroll" class="dup-left-pane">
            <div v-for="group in filteredGroups" :key="`dup-grp-${group.group_id}`" class="dup-group-card">
              <div class="dup-group-head">
                <div class="dup-group-head-left">
                  <span class="tag is-dark is-small">#{{ group.group_id }}</span>
                  <span
                    class="tag is-small"
                    :class="group.confidence === 'high' ? 'is-danger' : 'is-warning'"
                  >
                    {{ group.confidence === 'high' ? '確度: 高' : '確度: 中' }}
                  </span>
                  <strong class="is-size-7">{{ group.reason }}</strong>
                  <span class="is-size-7 has-text-grey">{{ group.files.length }} 件</span>
                </div>
                <div class="is-size-7 has-text-grey">
                  推奨削除で <strong>{{ prettyBytes(group.reclaimable_bytes) }}</strong> 解放可能
                </div>
              </div>

              <div class="dup-table-scroll">
                <table class="table is-fullwidth is-narrow is-hoverable dup-group-table mb-0">
                  <thead>
                    <tr>
                      <th style="width: 40px; text-align: center;">削除</th>
                      <th style="width: 148px;">サジェスト</th>
                      <th>ファイル名 / パス</th>
                      <th style="width: 96px;">マッチ</th>
                      <th style="width: 82px; white-space: nowrap;">サイズ</th>
                      <th style="width: 96px; white-space: nowrap;">解像度 / FPS</th>
                      <th style="width: 72px; white-space: nowrap;">時間</th>
                      <th style="width: 52px; text-align: center;">確認</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="f in group.files"
                      :key="`dup-file-${f.id}`"
                      :ref="`dupRow-${f.id}`"
                      class="dup-file-row"
                      :class="{
                        'is-row-delete-checked': !!selectedMap[f.id],
                        'is-row-keep': f.suggested_action === 'keep' && !selectedMap[f.id],
                        'is-row-previewing': previewFile && previewFile.id === f.id
                      }"
                      @click="previewInline(f, group)"
                    >
                      <td style="text-align: center;" @click.stop>
                        <input
                          type="checkbox"
                          :checked="!!selectedMap[f.id]"
                          :disabled="deleting"
                          @change="toggleSelect(f.id, $event.target.checked)"
                        />
                      </td>
                      <td>
                        <span
                          class="tag is-small"
                          :class="f.suggested_action === 'keep' ? 'is-success is-light' : 'is-danger is-light'"
                        >
                          {{ f.suggest_reason }}
                        </span>
                      </td>
                      <td class="dup-filename-cell">
                        <div class="dup-filename" :title="f.filename">{{ f.filename }}</div>
                        <div class="dup-filepath" :title="f.path">{{ f.path }}</div>
                      </td>
                      <td>
                        <template v-if="f.scene_id > 0">
                          <span class="tag is-info is-light is-small">{{ f.scene_code || `Scene #${f.scene_id}` }}</span>
                        </template>
                        <span v-else class="tag is-light is-small has-text-grey">未マッチ</span>
                      </td>
                      <td style="white-space: nowrap; font-size: 0.78rem;">
                        <strong>{{ prettyBytes(f.size) }}</strong>
                      </td>
                      <td style="white-space: nowrap; font-size: 0.76rem;">
                        <span v-if="f.video_width > 0">{{ f.video_width }}x{{ f.video_height }}</span>
                        <span v-else>-</span>
                        <span v-if="f.video_avgfps_val > 0" class="has-text-grey"><br>{{ Math.round(f.video_avgfps_val) }}fps</span>
                      </td>
                      <td style="white-space: nowrap; font-size: 0.78rem;">
                        {{ f.duration > 0 ? formatDuration(f.duration) : '-' }}
                      </td>
                      <td style="text-align: center;" @click.stop>
                        <b-button
                          v-if="f.type === 'video'"
                          size="is-small"
                          :type="previewFile && previewFile.id === f.id ? 'is-info' : 'is-light'"
                          icon-pack="mdi"
                          :icon-left="previewFile && previewFile.id === f.id ? 'volume-high' : 'play'"
                          title="右側プレビューで再生"
                          @click="previewInline(f, group)"
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <!-- 右ペイン: インライン動画プレビュー & 連続確認操作 -->
          <aside class="dup-right-pane">
            <div class="dup-preview-card">
              <div class="dup-preview-header">
                <div class="dup-preview-title-wrap">
                  <span class="tag is-info is-light is-small" v-if="previewGroup">#{{ previewGroup.group_id }}</span>
                  <strong class="is-size-7">確認プレビュー</strong>
                  <span v-if="previewIndex >= 0" class="is-size-7 has-text-grey">
                    ({{ previewIndex + 1 }} / {{ flatPreviewFiles.length }})
                  </span>
                </div>
                <div class="buttons has-addons mb-0">
                  <b-button
                    size="is-small"
                    type="is-light"
                    icon-pack="mdi"
                    icon-left="chevron-up"
                    :disabled="previewIndex <= 0"
                    title="前のファイル (↑)"
                    @click="stepPreview(-1)"
                  />
                  <b-button
                    size="is-small"
                    type="is-light"
                    icon-pack="mdi"
                    icon-left="chevron-down"
                    :disabled="previewIndex < 0 || previewIndex >= flatPreviewFiles.length - 1"
                    title="次のファイル (↓)"
                    @click="stepPreview(1)"
                  />
                </div>
              </div>

              <div v-if="!previewFile" class="dup-preview-empty">
                <b-icon pack="mdi" icon="play-circle-outline" size="is-large" class="has-text-grey-light" />
                <p class="mt-2 is-size-7 has-text-grey">
                  左のリストから行または再生ボタンを押すと、<br>
                  ここに動画をインライン表示して連続確認できます。
                </p>
              </div>

              <template v-else>
                <div class="dup-video-stage">
                  <video
                    v-if="previewFile.type === 'video'"
                    :key="`dup-inline-video-${previewFile.id}`"
                    ref="inlineVideo"
                    :src="previewVideoUrl"
                    class="dup-inline-video"
                    controls
                    autoplay
                    muted
                    playsinline
                    preload="metadata"
                  ></video>
                  <div v-else class="dup-nonvideo-notice">
                    <b-icon pack="mdi" icon="file-outline" size="is-medium" />
                    <span>動画以外のファイルです</span>
                  </div>
                </div>

                <div class="dup-preview-meta">
                  <div class="dup-preview-filename" :title="previewFile.filename">{{ previewFile.filename }}</div>
                  <div class="dup-preview-path" :title="previewFile.path">{{ previewFile.path }}</div>

                  <div class="dup-meta-tags">
                    <span
                      class="tag is-small"
                      :class="previewFile.suggested_action === 'keep' ? 'is-success is-light' : 'is-danger is-light'"
                    >
                      {{ previewFile.suggest_reason }}
                    </span>
                    <span v-if="previewFile.scene_id > 0" class="tag is-info is-light is-small">
                      {{ previewFile.scene_code || `Scene #${previewFile.scene_id}` }}
                    </span>
                    <span v-else class="tag is-light is-small has-text-grey">未マッチ</span>
                  </div>

                  <div class="dup-meta-grid">
                    <div class="dup-meta-item">
                      <span class="dup-meta-label">サイズ</span>
                      <span class="dup-meta-val">{{ prettyBytes(previewFile.size) }}</span>
                    </div>
                    <div class="dup-meta-item">
                      <span class="dup-meta-label">再生時間</span>
                      <span class="dup-meta-val">{{ previewFile.duration > 0 ? formatDuration(previewFile.duration) : '-' }}</span>
                    </div>
                    <div class="dup-meta-item">
                      <span class="dup-meta-label">解像度 / FPS</span>
                      <span class="dup-meta-val">
                        {{ previewFile.video_width > 0 ? `${previewFile.video_width}x${previewFile.video_height}` : '-' }}
                        {{ previewFile.video_avgfps_val > 0 ? `/ ${Math.round(previewFile.video_avgfps_val)}fps` : '' }}
                      </span>
                    </div>
                    <div class="dup-meta-item">
                      <span class="dup-meta-label">ビットレート</span>
                      <span class="dup-meta-val">
                        {{ previewFile.video_bitrate > 0 ? `${prettyBytes(previewFile.video_bitrate, { bits: true })}/s` : '-' }}
                      </span>
                    </div>
                    <div class="dup-meta-item dup-meta-wide">
                      <span class="dup-meta-label">作成日</span>
                      <span class="dup-meta-val">{{ formatDateTime(previewFile.created_time) }}</span>
                    </div>
                  </div>
                </div>

                <div class="dup-preview-actions">
                  <b-button
                    size="is-small"
                    expanded
                    :type="selectedMap[previewFile.id] ? 'is-danger' : 'is-danger is-outlined'"
                    icon-pack="mdi"
                    :icon-left="selectedMap[previewFile.id] ? 'checkbox-marked' : 'checkbox-blank-outline'"
                    :disabled="deleting"
                    @click="toggleSelect(previewFile.id, !selectedMap[previewFile.id])"
                  >
                    {{ selectedMap[previewFile.id] ? '削除対象に選択中（クリックで解除）' : 'このファイルを削除対象にする' }}
                  </b-button>

                  <div class="dup-preview-subactions">
                    <b-button
                      size="is-small"
                      type="is-light"
                      icon-pack="mdi"
                      icon-left="arrow-up"
                      :disabled="previewIndex <= 0"
                      @click="stepPreview(-1)"
                    >
                      前へ
                    </b-button>
                    <b-button
                      size="is-small"
                      type="is-info is-light"
                      icon-pack="mdi"
                      icon-left="arrow-down"
                      :disabled="previewIndex < 0 || previewIndex >= flatPreviewFiles.length - 1"
                      @click="stepPreview(1)"
                    >
                      次へ
                    </b-button>
                    <b-button
                      v-if="previewFile.type === 'video'"
                      size="is-small"
                      type="is-dark is-outlined"
                      icon-pack="mdi"
                      icon-left="fullscreen"
                      title="VRプレイヤーで拡大表示"
                      @click="openOverlayPlayer(previewFile)"
                    >
                      VR表示
                    </b-button>
                  </div>
                </div>
              </template>
            </div>
          </aside>
        </div>
      </section>

      <footer class="modal-card-foot dup-modal-foot">
        <div class="is-size-7 has-text-grey">
          <span v-if="deleteStatusText" class="has-text-weight-semibold has-text-danger">{{ deleteStatusText }}</span>
          <span v-else>リスト行をクリックで右側にインライン再生（↑ / ↓ キーで連続移動・チェックを入れたファイルは完全削除）</span>
        </div>
        <div class="buttons mb-0">
          <b-button :disabled="deleting" @click="close">閉じる</b-button>
          <b-button
            type="is-danger"
            icon-pack="mdi"
            icon-left="delete-outline"
            :loading="deleting"
            :disabled="loading || deleting || selectedIds.length === 0"
            @click="confirmDeleteSelected"
          >
            選択した {{ selectedIds.length }} 件を削除（{{ prettyBytes(selectedBytes) }}）
          </b-button>
        </div>
      </footer>
    </div>
  </div>
</template>

<script>
import ky from 'ky'
import prettyBytes from 'pretty-bytes'
import { format, parseISO } from 'date-fns'

export default {
  name: 'DuplicateFilesModal',
  props: {
    active: {
      type: Boolean,
      default: false
    }
  },
  data () {
    return {
      loading: false,
      deleting: false,
      includeNonVideo: false,
      confidenceFilter: 'all',
      totalScanned: 0,
      groups: [],
      selectedMap: {},
      previewFile: null,
      previewGroup: null,
      deleteStatusText: '',
      prettyBytes
    }
  },
  computed: {
    highConfidenceCount () {
      return this.groups.filter(g => g.confidence === 'high').length
    },
    mediumConfidenceCount () {
      return this.groups.filter(g => g.confidence === 'medium').length
    },
    filteredGroups () {
      if (this.confidenceFilter === 'all') return this.groups
      return this.groups.filter(g => g.confidence === this.confidenceFilter)
    },
    flatPreviewFiles () {
      const list = []
      for (const group of this.filteredGroups) {
        for (const file of group.files) {
          list.push({ file, group })
        }
      }
      return list
    },
    previewIndex () {
      if (!this.previewFile) return -1
      return this.flatPreviewFiles.findIndex(item => item.file.id === this.previewFile.id)
    },
    previewVideoUrl () {
      if (!this.previewFile) return ''
      return `/api/dms/file/${this.previewFile.id}?dnt=true`
    },
    allFilesById () {
      const map = {}
      for (const g of this.groups) {
        for (const f of g.files) {
          map[f.id] = f
        }
      }
      return map
    },
    selectedIds () {
      return Object.keys(this.selectedMap)
        .filter(id => this.selectedMap[id] && this.allFilesById[id])
        .map(id => Number(id))
    },
    selectedBytes () {
      return this.selectedIds.reduce((sum, id) => {
        const f = this.allFilesById[id]
        return sum + (f ? (f.size || 0) : 0)
      }, 0)
    }
  },
  watch: {
    active (val) {
      if (val) {
        this.confidenceFilter = 'all'
        this.deleteStatusText = ''
        this.previewFile = null
        this.previewGroup = null
        this.loadDuplicates()
        window.addEventListener('keydown', this.handleKeydown)
      } else {
        window.removeEventListener('keydown', this.handleKeydown)
      }
    }
  },
  beforeDestroy () {
    window.removeEventListener('keydown', this.handleKeydown)
  },
  methods: {
    handleKeydown (e) {
      if (!this.active || this.loading || this.deleting) return
      if (this.$store.state.overlay.player && this.$store.state.overlay.player.show) return
      const tag = e.target && e.target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault()
        this.stepPreview(1)
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault()
        this.stepPreview(-1)
      }
    },
    formatDateTime (val) {
      if (!val) return '-'
      try {
        return format(parseISO(val), 'yyyy-MM-dd HH:mm')
      } catch (_) {
        return val
      }
    },
    formatDuration (sec) {
      const s = Math.max(0, Math.round(sec))
      const h = Math.floor(s / 3600)
      const m = Math.floor((s % 3600) / 60)
      const r = s % 60
      if (h > 0) {
        return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
      }
      return `${m}:${String(r).padStart(2, '0')}`
    },
    async loadDuplicates () {
      this.loading = true
      this.deleteStatusText = ''
      try {
        const res = await ky.get('/api_custom/files/duplicates', {
          searchParams: { includeNonVideo: this.includeNonVideo ? 'true' : 'false' },
          timeout: 60000
        }).json()
        this.totalScanned = res.total_scanned || 0
        this.groups = Array.isArray(res.groups) ? res.groups : []
        this.selectSuggested()
        if (this.filteredGroups.length > 0 && this.filteredGroups[0].files.length > 0) {
          this.previewInline(this.filteredGroups[0].files[0], this.filteredGroups[0], false)
        } else {
          this.previewFile = null
          this.previewGroup = null
        }
      } catch (err) {
        console.error('Failed to detect duplicate files:', err)
        this.$buefy.toast.open({ message: '重複ファイルの検出に失敗しました', type: 'is-danger' })
      } finally {
        this.loading = false
      }
    },
    selectSuggested () {
      const next = {}
      for (const g of this.filteredGroups) {
        for (const f of g.files) {
          if (f.suggested_action === 'delete') {
            next[f.id] = true
          }
        }
      }
      this.selectedMap = next
    },
    clearSelection () {
      this.selectedMap = {}
    },
    toggleSelect (id, checked) {
      if (checked) {
        this.$set(this.selectedMap, id, true)
      } else {
        this.$delete(this.selectedMap, id)
      }
    },
    previewInline (file, group, scrollIntoView = false) {
      this.previewFile = file
      this.previewGroup = group || null
      if (scrollIntoView) {
        this.$nextTick(() => {
          const refVal = this.$refs[`dupRow-${file.id}`]
          const el = Array.isArray(refVal) ? refVal[0] : refVal
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
          }
        })
      }
    },
    stepPreview (delta) {
      const list = this.flatPreviewFiles
      if (list.length === 0) return
      const cur = this.previewIndex
      const nextIdx = cur < 0 ? 0 : Math.min(list.length - 1, Math.max(0, cur + delta))
      const target = list[nextIdx]
      if (target) {
        this.previewInline(target.file, target.group, true)
      }
    },
    openOverlayPlayer (file) {
      const vid = this.$refs.inlineVideo
      if (vid && typeof vid.pause === 'function') {
        vid.pause()
      }
      this.$store.commit('overlay/showPlayer', { file })
    },
    confirmDeleteSelected () {
      const ids = [...this.selectedIds]
      if (ids.length === 0 || this.deleting) return
      const bytesLabel = this.prettyBytes(this.selectedBytes)
      this.$buefy.dialog.confirm({
        title: '重複ファイルの削除確認',
        message: `選択した <strong>${ids.length} 件</strong>（合計 <strong>${bytesLabel}</strong>）のファイルをディスクおよび DB から完全に削除します。この操作は元に戻せません。よろしいですか？`,
        confirmText: '削除する',
        cancelText: 'キャンセル',
        type: 'is-danger',
        hasIcon: true,
        onConfirm: () => this.executeDeleteSelected(ids)
      })
    },
    async executeDeleteSelected (ids) {
      const vid = this.$refs.inlineVideo
      if (vid && typeof vid.pause === 'function') {
        vid.pause()
      }
      this.deleting = true
      let deletedCount = 0
      let failCount = 0

      for (let i = 0; i < ids.length; i++) {
        const id = ids[i]
        this.deleteStatusText = `削除中... (${i + 1} / ${ids.length})`
        try {
          await ky.delete(`/api/files/file/${id}`, { timeout: 60000 })
          deletedCount++
        } catch (err) {
          console.error('Failed to delete duplicate file', id, err)
          failCount++
        }
      }

      this.deleting = false
      this.deleteStatusText = ''
      this.$store.dispatch('files/load')

      if (failCount === 0) {
        this.$buefy.toast.open({
          message: `${deletedCount} 件の重複ファイルを削除しました`,
          type: 'is-success',
          duration: 4000
        })
      } else {
        this.$buefy.toast.open({
          message: `削除完了: 成功 ${deletedCount} 件 / 失敗 ${failCount} 件`,
          type: 'is-warning',
          duration: 5000
        })
      }

      await this.loadDuplicates()
    },
    close () {
      if (this.deleting) return
      const vid = this.$refs.inlineVideo
      if (vid && typeof vid.pause === 'function') {
        vid.pause()
      }
      this.$emit('close')
    }
  }
}
</script>

<style scoped>
.dup-modal-root {
  z-index: 38;
}

.dup-modal-card {
  width: 96vw;
  max-width: 1720px;
  height: 92vh;
}

.dup-head-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.dup-modal-body {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  padding: 0.75rem 0.9rem;
}

.dup-toolbar {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
  padding: 0.55rem 0.85rem;
  margin-bottom: 0;
  background: #f8fafc;
}

.dup-toolbar-left,
.dup-toolbar-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}

.dup-state-box {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 3rem 1rem;
}

.dup-split-layout {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  gap: 0.8rem;
  overflow: hidden;
}

.dup-left-pane {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 4px;
}

.dup-right-pane {
  flex: 0 0 clamp(360px, 34vw, 520px);
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.dup-preview-card {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  overflow: hidden;
}

.dup-preview-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.5rem 0.7rem;
  background: #f1f5f9;
  border-bottom: 1px solid #e2e8f0;
}

.dup-preview-title-wrap {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.dup-preview-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 1.5rem;
}

.dup-video-stage {
  flex-shrink: 0;
  background: #0f172a;
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 16 / 9;
  max-height: 46%;
  overflow: hidden;
}

.dup-inline-video {
  width: 100%;
  height: 100%;
  background: #000000;
  object-fit: contain;
}

.dup-nonvideo-notice {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.4rem;
  color: #cbd5e1;
  font-size: 0.85rem;
}

.dup-preview-meta {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 0.7rem 0.85rem;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.dup-preview-filename {
  font-size: 0.88rem;
  font-weight: 700;
  color: #0f172a;
  word-break: break-all;
}

.dup-preview-path {
  font-size: 0.72rem;
  color: #64748b;
  word-break: break-all;
}

.dup-meta-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.dup-meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.4rem 0.6rem;
  margin-top: 0.25rem;
  padding: 0.55rem 0.65rem;
  border-radius: 6px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}

.dup-meta-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.dup-meta-wide {
  grid-column: span 2;
}

.dup-meta-label {
  font-size: 0.68rem;
  color: #64748b;
  font-weight: 600;
}

.dup-meta-val {
  font-size: 0.8rem;
  color: #0f172a;
  font-weight: 600;
}

.dup-preview-actions {
  flex-shrink: 0;
  padding: 0.65rem 0.8rem;
  background: #f8fafc;
  border-top: 1px solid #e2e8f0;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.dup-preview-subactions {
  display: flex;
  gap: 0.45rem;
}

.dup-preview-subactions .button {
  flex: 1;
}

.dup-group-card {
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #ffffff;
  margin-bottom: 0.75rem;
}

.dup-group-card:last-child {
  margin-bottom: 0;
}

.dup-group-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.45rem 0.7rem;
  background: #f1f5f9;
  border-bottom: 1px solid #e2e8f0;
  border-radius: 7px 7px 0 0;
}

.dup-group-head-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}

.dup-table-scroll {
  overflow-x: auto;
}

.dup-group-table th {
  font-size: 0.74rem;
  background: #f8fafc;
}

.dup-group-table td {
  vertical-align: middle;
}

.dup-file-row {
  cursor: pointer;
}

.dup-filename-cell {
  max-width: 280px;
}

.dup-filename {
  font-size: 0.8rem;
  font-weight: 600;
  word-break: break-all;
}

.dup-filepath {
  font-size: 0.68rem;
  color: #64748b;
  word-break: break-all;
}

.is-row-delete-checked {
  background-color: #fef2f2 !important;
}

.is-row-keep {
  background-color: #f0fdf4 !important;
}

.is-row-previewing {
  outline: 2px solid #0284c7;
  outline-offset: -2px;
  background-color: #e0f2fe !important;
}

.dup-modal-foot {
  justify-content: space-between;
  align-items: center;
  padding: 0.7rem 1rem;
}

@media (max-width: 1100px) {
  .dup-split-layout {
    flex-direction: column;
  }
  .dup-right-pane {
    flex: 0 0 320px;
    width: 100%;
  }
  .dup-video-stage {
    max-height: 180px;
  }
}
</style>
