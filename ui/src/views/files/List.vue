<template>
  <div>
    <div class="columns">
      <div class="column">
        <b-loading :is-full-page="true" :active.sync="isLoading"></b-loading>
        <div v-if="items.length > 0 && !isLoading">
          <div class="bulk-action-bar mb-3" v-if="checkedRows.length > 0 || fileState === 'unmatched_prev'">
            <div class="is-flex is-align-items-center" style="gap: 0.5rem; flex-wrap: wrap;">
              <b-button size="is-small" @click="selectAllItems">
                表示中をすべて選択 ({{ items.length }}件)
              </b-button>
              <b-button size="is-small" :disabled="checkedRows.length === 0" @click="checkedRows = []">
                選択解除
              </b-button>
              <span v-if="checkedRows.length > 0" class="tag is-warning is-light">
                選択中: {{ checkedRows.length }}件（{{ prettyBytes(checkedTotalSize) }}）
              </span>
            </div>
            <b-button
              type="is-danger"
              size="is-small"
              icon-pack="fas"
              icon-left="trash"
              :disabled="checkedRows.length === 0"
              :loading="isBulkDeleting"
              @click="bulkRemoveFiles"
            >
              選択したファイルを一括削除 ({{ checkedRows.length }}件)
            </b-button>
          </div>
          <b-table :data="items" ref="table" backend-sorting :default-sort="[sortField, sortOrder]" @sort="onSort"
                   checkable :checked-rows.sync="checkedRows" :paginated="true">
            <b-table-column style="word-break:break-all;" class="is-one-fifth" field="filename" :label="$t('File')"
                            sortable v-slot="props">
              {{ props.row.filename }}
              <span v-if="props.row.scene_id === 0 && props.row.unmatched_reason === 'scene_deleted'" class="tag is-danger is-light is-small ml-1">
                シーン削除済
              </span>
              <span v-else-if="props.row.scene_id === 0 && props.row.unmatched_reason === 'manual'" class="tag is-warning is-light is-small ml-1">
                手動Unmatch
              </span>
              <br/><small>{{ props.row.path }}</small>
            </b-table-column>
            <b-table-column field="created_time" :label="$t('Created')" style="white-space: nowrap;" sortable
                            v-slot="props">
              {{ format(parseISO(props.row.created_time), "yyyy-MM-dd hh:mm:ss") }}
            </b-table-column>
            <b-table-column field="size" :label="$t('Size')" style="white-space: nowrap;" sortable v-slot="props">
              {{ prettyBytes(props.row.size) }}
            </b-table-column>
            <b-table-column field="video_width" :label="$t('Width')" sortable v-slot="props">
              <span v-if="props.row.video_width !== 0">{{ props.row.video_width }}</span>
              <span v-else>-</span>
            </b-table-column>
            <b-table-column field="video_height" :label="$t('Height')" sortable v-slot="props">
              <span v-if="props.row.video_height !== 0">{{ props.row.video_height }}</span>
              <span v-else>-</span>
            </b-table-column>
            <b-table-column field="video_bitrate" :label="$t('Bitrate')" style="white-space: nowrap;" sortable
                            v-slot="props">
              <span v-if="props.row.video_bitrate !== 0">{{ prettyBytes(props.row.video_bitrate, { bits: true }) }}/s</span>
              <span v-else>-</span>
            </b-table-column>
            <b-table-column field="duration" :label="$t('Duration')" style="white-space: nowrap;" sortable
                            v-slot="props">
              <span v-if="props.row.duration !== 0">{{ humanizeSeconds(props.row.duration) }}</span>
              <span v-else>-</span>
            </b-table-column>
            <b-table-column field="video_avgfps_val" :label="$t('FPS')" style="white-space: nowrap;" sortable
                            v-slot="props">
              <span v-if="props.row.video_avgfps_val !== 0">{{ props.row.video_avgfps_val }}</span>
              <span v-else>-</span>
            </b-table-column>
            <b-table-column v-slot="props">
              <div class="block">
                <b-button @click="play(props.row)" v-if="props.row.type === 'video'">{{ $t('Play') }}</b-button>
                <b-button v-if="props.row.scene_id === 0" class="is-primary is-outlined" @click="match(props.row)">{{ $t('Match') }}</b-button>
                <b-button v-else class="is-outlined" @click="unmatch(props.row)">{{ $t('Unmatch') }}</b-button>
              </div>
            </b-table-column>
            <b-table-column style="white-space: nowrap;" v-slot="props">
              <button class="button is-success is-outlined" @click="createScene(props.row)" :title="$t('Create a custom scene for this file')" style="margin-right: 3px;">
                <b-icon pack="fas" icon="plus-square"></b-icon>
              </button>
              <button class="button is-danger is-outlined" @click='removeFile(props.row)' title='Delete file from disk'>
                <b-icon pack="fas" icon="trash"></b-icon>
              </button>
            </b-table-column>
          </b-table>
        </div>
        <div v-if="items.length === 0 && !isLoading">
          <section class="hero is-large">
            <div class="hero-body">
              <div class="container has-text-centered">
                <h1 class="title">
                  <span class="icon">
                    <i class="far fa-check-circle is-superlarge"></i>
                  </span>
                </h1>
                <h2 class="subtitle">
                  {{ $t('No files matching your selection') }}
                </h2>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import prettyBytes from 'pretty-bytes'
import { format, parseISO } from 'date-fns'
import ky from 'ky'

export default {
  name: 'List',
  data () {
    return {
      files: [],
      checkedRows: [],
      isBulkDeleting: false,
      prettyBytes,
      format,
      parseISO,
      sortField: 'created_time',
      sortOrder: 'desc'
    }
  },
  computed: {
    isLoading () {
      return this.$store.state.files.isLoading
    },
    items () {
      return this.$store.state.files.items
    },
    fileState () {
      return this.$store.state.files.filters.state
    },
    checkedTotalSize () {
      return this.checkedRows.reduce((sum, f) => sum + (f && f.size ? f.size : 0), 0)
    }
  },
  watch: {
    items () {
      this.checkedRows = []
    }
  },
  mounted () {
    this.$store.state.files.filters.sort = `${this.sortField}_${this.sortOrder}`
    this.$store.dispatch('files/load')
  },
  methods: {
    onSort (field, order) {
      this.sortField = field
      this.sortOrder = order
      this.$store.state.files.filters.sort = `${field}_${order}`
      this.$store.dispatch('files/load')
    },
    play (file) {
      this.$store.commit('overlay/showPlayer', { file: file })
    },
    match (file) {
      this.$store.commit('overlay/showMatch', { file: file })
    },
    unmatch (file) {
      ky.post('/api/files/unmatch', {
        json: {
          file_id: file.id
        }
      }).then(data => {
            this.$store.dispatch('files/load')
      })
    },
    createScene (file) {
      this.$store.commit('overlay/createCustomScene', { file: file })
    },
    humanizeSeconds (seconds) {
      return new Date(seconds * 1000).toISOString().substr(11, 8)
    },
    removeFile (file) {
      this.$buefy.dialog.confirm({
        title: 'Remove file',
        message: `You're about to remove file <strong>${file.filename}</strong> from <strong>disk</strong>.`,
        type: 'is-danger',
        hasIcon: true,
        onConfirm: () => {
          ky.delete(`/api/files/file/${file.id}`).json().then(data => {
            this.$store.dispatch('files/load')
          })
        }
      })
    },
    selectAllItems () {
      this.checkedRows = [...this.items]
    },
    bulkRemoveFiles () {
      if (this.checkedRows.length === 0 || this.isBulkDeleting) return
      const targets = [...this.checkedRows]
      const totalSize = this.prettyBytes(this.checkedTotalSize)
      this.$buefy.dialog.confirm({
        title: 'ファイルの一括削除',
        message: `選択中の <strong>${targets.length} 件</strong>（合計 ${totalSize}）を<strong>ディスクおよびDBから完全に削除</strong>します。よろしいですか？`,
        type: 'is-danger',
        hasIcon: true,
        cancelText: 'キャンセル',
        confirmText: '一括削除',
        onConfirm: async () => {
          this.isBulkDeleting = true
          try {
            const res = await ky.post('/api/files/bulk_delete', {
              json: { file_ids: targets.map(f => f.id) },
              timeout: 120000
            }).json()
            const deleted = res && typeof res.deleted === 'number' ? res.deleted : 0
            const errors = res && Array.isArray(res.errors) ? res.errors : []
            if (errors.length > 0) {
              this.$buefy.toast.open({
                message: `${deleted} 件を削除しました（失敗: ${errors.length} 件）`,
                type: 'is-warning',
                duration: 5000
              })
            } else {
              this.$buefy.toast.open({
                message: `${deleted} 件のファイルを削除しました`,
                type: 'is-success',
                duration: 3000
              })
            }
            this.checkedRows = []
            this.$store.dispatch('files/load')
          } catch (e) {
            this.$buefy.toast.open({
              message: '一括削除に失敗しました',
              type: 'is-danger',
              duration: 5000
            })
          } finally {
            this.isBulkDeleting = false
          }
        }
      })
    }
  }
}
</script>

<style scoped>
.bulk-action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.6rem 0.85rem;
  background: #f5f5f5;
  border: 1px solid #dbdbdb;
  border-radius: 6px;
}

small {
  opacity: 0.6;
}

.is-superlarge {
  height: 96px;
  max-height: 96px;
  max-width: 96px;
  min-height: 96px;
  min-width: 96px;
  width: 96px;
}
</style>
