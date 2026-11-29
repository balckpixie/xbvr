<template>
  <div class="container is-fluid delete-requests-page">
    <div class="dr-header">
      <div>
        <h1 class="title is-4 dr-title">HereSphere 削除要求ファイル一覧</h1>
        <p class="dr-sub">
          HereSphere の Collection2 で削除ボタンが押されたファイルの一覧です。内容を確認のうえ、完全削除または要求取消を実行してください。
        </p>
      </div>
      <div class="dr-actions">
        <button type="button" class="button is-small is-light" :disabled="loading" @click="loadItems">
          <b-icon pack="mdi" icon="refresh" size="is-small" />
          <span>再読み込み</span>
        </button>
        <button
          type="button"
          class="button is-small is-danger"
          :disabled="loading || items.length === 0"
          @click="confirmDeleteAll"
        >
          <b-icon pack="mdi" icon="delete-sweep" size="is-small" />
          <span>すべて完全削除 ({{ items.length }})</span>
        </button>
      </div>
    </div>

    <div v-if="loading && items.length === 0" class="dr-empty">
      読み込み中...
    </div>

    <div v-else-if="items.length === 0" class="dr-empty">
      現在、削除要求されたファイルはありません。
    </div>

    <div v-else class="table-container dr-table-wrap">
      <table class="table is-fullwidth is-striped is-hoverable dr-table">
        <thead>
          <tr>
            <th>女優名</th>
            <th>シーン</th>
            <th>ファイル名 / パス</th>
            <th class="has-text-right">サイズ</th>
            <th>要求日時</th>
            <th class="has-text-right">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.file_id">
            <td class="dr-actor">{{ item.actor_name || '-' }}</td>
            <td>
              <div class="dr-scene-id">{{ item.scene_id || item.scene_db_id }}</div>
              <div class="dr-scene-title">{{ item.scene_title }}</div>
            </td>
            <td>
              <div class="dr-filename">{{ item.filename }}</div>
              <div class="dr-filepath">{{ item.path }}</div>
            </td>
            <td class="has-text-right dr-size">{{ formatSize(item.size) }}</td>
            <td class="dr-date">{{ item.requested_at }}</td>
            <td class="has-text-right dr-row-actions">
              <button
                type="button"
                class="button is-small is-light"
                :disabled="busyId === item.file_id"
                @click="dismissRequest(item)"
              >
                要求取消
              </button>
              <button
                type="button"
                class="button is-small is-danger"
                :disabled="busyId === item.file_id"
                @click="confirmDeleteOne(item)"
              >
                完全削除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script>
import ky from 'ky'

export default {
  name: 'DeleteRequests',
  data () {
    return {
      items: [],
      loading: false,
      busyId: null
    }
  },
  mounted () {
    this.loadItems()
  },
  methods: {
    async loadItems () {
      this.loading = true
      try {
        const res = await ky.get('/api/files/heresphere_delete_requests').json()
        this.items = Array.isArray(res.items) ? res.items : []
      } catch (e) {
        this.$buefy.toast.open({ message: '削除要求一覧の取得に失敗しました', type: 'is-danger' })
      } finally {
        this.loading = false
      }
    },
    formatSize (bytes) {
      if (!bytes || bytes <= 0) return '-'
      const gb = bytes / (1024 * 1024 * 1024)
      if (gb >= 1) return `${gb.toFixed(2)} GB`
      const mb = bytes / (1024 * 1024)
      return `${mb.toFixed(1)} MB`
    },
    async dismissRequest (item) {
      this.busyId = item.file_id
      try {
        await ky.post(`/api/files/heresphere_delete_requests/dismiss/${item.file_id}`, { json: {} }).json()
        this.items = this.items.filter(x => x.file_id !== item.file_id)
        this.$buefy.toast.open({ message: `削除要求を解除しました: ${item.filename}`, type: 'is-info' })
      } catch (e) {
        this.$buefy.toast.open({ message: '要求取消に失敗しました', type: 'is-danger' })
      } finally {
        this.busyId = null
      }
    },
    confirmDeleteOne (item) {
      this.$buefy.dialog.confirm({
        title: 'ファイルの完全削除',
        message: `以下のファイルをディスクおよびデータベースから完全に削除しますか？この操作は元に戻せません。<br><br><strong>${item.filename}</strong>`,
        confirmText: '完全削除する',
        cancelText: 'キャンセル',
        type: 'is-danger',
        hasIcon: true,
        onConfirm: () => this.executeDeleteOne(item)
      })
    },
    async executeDeleteOne (item) {
      this.busyId = item.file_id
      try {
        await ky.delete(`/api/files/heresphere_delete_requests/${item.file_id}`).json()
        this.items = this.items.filter(x => x.file_id !== item.file_id)
        this.$buefy.toast.open({ message: `完全削除しました: ${item.filename}`, type: 'is-success' })
      } catch (e) {
        this.$buefy.toast.open({ message: '完全削除に失敗しました', type: 'is-danger' })
      } finally {
        this.busyId = null
      }
    },
    confirmDeleteAll () {
      this.$buefy.dialog.confirm({
        title: '一括完全削除の確認',
        message: `一覧にある <strong>${this.items.length} 件</strong> のファイルをディスクおよびデータベースから完全に削除しますか？この操作は元に戻せません。`,
        confirmText: 'すべて完全削除する',
        cancelText: 'キャンセル',
        type: 'is-danger',
        hasIcon: true,
        onConfirm: () => this.executeDeleteAll()
      })
    },
    async executeDeleteAll () {
      this.loading = true
      try {
        const res = await ky.post('/api/files/heresphere_delete_requests/execute_all', { json: {} }).json()
        this.items = []
        this.$buefy.toast.open({ message: `${res.deleted || 0} 件のファイルを完全削除しました`, type: 'is-success' })
      } catch (e) {
        this.$buefy.toast.open({ message: '一括削除に失敗しました', type: 'is-danger' })
      } finally {
        this.loading = false
      }
    }
  }
}
</script>

<style scoped>
.delete-requests-page {
  padding: 1.25rem;
}

.dr-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.25rem;
}

.dr-title {
  margin-bottom: 0.35rem !important;
}

.dr-sub {
  font-size: 0.85rem;
  color: #64748b;
}

.dr-actions {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}

.dr-empty {
  padding: 3rem 1rem;
  text-align: center;
  color: #64748b;
  background: rgba(148, 163, 184, 0.08);
  border-radius: 8px;
}

.dr-table-wrap {
  border-radius: 8px;
  overflow-x: auto;
}

.dr-actor {
  font-weight: 700;
  white-space: nowrap;
}

.dr-scene-id {
  font-size: 0.78rem;
  font-weight: 700;
  color: #0284c7;
}

.dr-scene-title {
  font-size: 0.84rem;
  max-width: 320px;
}

.dr-filename {
  font-weight: 600;
  font-size: 0.84rem;
  word-break: break-all;
}

.dr-filepath {
  font-size: 0.75rem;
  color: #64748b;
  word-break: break-all;
}

.dr-size,
.dr-date {
  white-space: nowrap;
  font-size: 0.82rem;
}

.dr-row-actions {
  white-space: nowrap;
}

.dr-row-actions .button + .button {
  margin-left: 0.4rem;
}
</style>
