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
        <div v-if="loading" class="has-text-centered py-6">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-medium" />
          <p class="mt-2">ファイルサイズ・再生時間・品番から重複ファイルを検査中...</p>
        </div>

        <div v-else-if="filteredGroups.length === 0" class="has-text-centered py-6 has-text-grey">
          <b-icon pack="mdi" icon="check-circle-outline" size="is-large" type="is-success" />
          <p class="mt-2 is-size-6">重複ファイルは検出されませんでした。</p>
        </div>

        <!-- 重複グループ一覧 -->
        <div v-else class="dup-groups-scroll">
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

            <table class="table is-fullwidth is-narrow is-hoverable dup-group-table mb-0">
              <thead>
                <tr>
                  <th style="width: 44px; text-align: center;">削除</th>
                  <th style="width: 170px;">サジェスト</th>
                  <th>ファイル名 / パス</th>
                  <th style="width: 120px;">マッチ状態</th>
                  <th style="width: 95px; white-space: nowrap;">サイズ</th>
                  <th style="width: 105px; white-space: nowrap;">解像度 / FPS</th>
                  <th style="width: 95px; white-space: nowrap;">ビットレート</th>
                  <th style="width: 82px; white-space: nowrap;">再生時間</th>
                  <th style="width: 112px; white-space: nowrap;">作成日</th>
                  <th style="width: 64px; text-align: center;">確認</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="f in group.files"
                  :key="`dup-file-${f.id}`"
                  :class="{
                    'is-row-delete-checked': !!selectedMap[f.id],
                    'is-row-keep': f.suggested_action === 'keep' && !selectedMap[f.id]
                  }"
                >
                  <td style="text-align: center;">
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
                  <td style="white-space: nowrap; font-size: 0.82rem;">
                    <strong>{{ prettyBytes(f.size) }}</strong>
                  </td>
                  <td style="white-space: nowrap; font-size: 0.8rem;">
                    <span v-if="f.video_width > 0">{{ f.video_width }}x{{ f.video_height }}</span>
                    <span v-else>-</span>
                    <span v-if="f.video_avgfps_val > 0" class="has-text-grey"> / {{ Math.round(f.video_avgfps_val) }}fps</span>
                  </td>
                  <td style="white-space: nowrap; font-size: 0.8rem;">
                    <span v-if="f.video_bitrate > 0">{{ prettyBytes(f.video_bitrate, { bits: true }) }}/s</span>
                    <span v-else>-</span>
                  </td>
                  <td style="white-space: nowrap; font-size: 0.8rem;">
                    {{ f.duration > 0 ? formatDuration(f.duration) : '-' }}
                  </td>
                  <td style="white-space: nowrap; font-size: 0.78rem;">
                    {{ formatDateTime(f.created_time) }}
                  </td>
                  <td style="text-align: center;">
                    <b-button
                      v-if="f.type === 'video'"
                      size="is-small"
                      type="is-light"
                      icon-pack="mdi"
                      icon-left="play"
                      title="動画を再生して確認"
                      @click="playFile(f)"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <footer class="modal-card-foot dup-modal-foot">
        <div class="is-size-7 has-text-grey">
          <span v-if="deleteStatusText" class="has-text-weight-semibold has-text-danger">{{ deleteStatusText }}</span>
          <span v-else>チェックを入れたファイルはディスクおよび DB から完全に削除されます。</span>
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
        this.loadDuplicates()
      }
    }
  },
  methods: {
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
    playFile (file) {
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
      this.$emit('close')
    }
  }
}
</script>

<style scoped>
.dup-modal-root {
  z-index: 48;
}

.dup-modal-card {
  width: 95vw;
  max-width: 1500px;
  height: 90vh;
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
  gap: 0.75rem;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  padding: 0.9rem 1rem;
}

.dup-toolbar {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.65rem 0.9rem;
  margin-bottom: 0;
  background: #f8fafc;
}

.dup-toolbar-left,
.dup-toolbar-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
}

.dup-groups-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: block;
  padding-right: 4px;
}

.dup-group-card {
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  overflow-x: auto;
  overflow-y: visible;
  background: #ffffff;
  margin-bottom: 0.85rem;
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
  padding: 0.5rem 0.75rem;
  background: #f1f5f9;
  border-bottom: 1px solid #e2e8f0;
}

.dup-group-head-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
}

.dup-group-table th {
  font-size: 0.76rem;
  background: #f8fafc;
}

.dup-group-table td {
  vertical-align: middle;
}

.dup-filename-cell {
  max-width: 340px;
}

.dup-filename {
  font-size: 0.82rem;
  font-weight: 600;
  word-break: break-all;
}

.dup-filepath {
  font-size: 0.7rem;
  color: #64748b;
  word-break: break-all;
}

.is-row-delete-checked {
  background-color: #fef2f2 !important;
}

.is-row-keep {
  background-color: #f0fdf4 !important;
}

.dup-modal-foot {
  justify-content: space-between;
  align-items: center;
  padding: 0.75rem 1rem;
}
</style>
