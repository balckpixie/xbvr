<template>
  <span class="delete-button-wrap">
    <a
      :class="buttonClass"
      @click.stop="openConfirm"
      :title="item.id == 0 ? 'Display scene details': 'Delete scene details'">
      <b-icon pack="mdi" icon="delete" size="is-small" />
    </a>

    <b-modal :active.sync="showConfirmModal" has-modal-card trap-focus append-to-body :width="460">
      <div class="modal-card delete-scene-confirm-card">
        <header class="modal-card-head">
          <p class="modal-card-title is-size-6 has-text-weight-bold">
            <b-icon pack="mdi" icon="alert-circle-outline" size="is-small" type="is-danger" class="mr-2" />
            シーンの削除
          </p>
          <button type="button" class="delete" :disabled="deleting" @click="showConfirmModal = false"></button>
        </header>
        <section class="modal-card-body">
          <p class="mb-2">
            <strong>{{ item.title || item.scene_id || `Scene #${item.id}` }}</strong>
            <span v-if="item.studio" class="has-text-grey">（{{ item.studio }}）</span>
            を削除します。
          </p>
          <p class="is-size-7 has-text-grey mb-4">
            既存のスクレイピング対象シーンの場合、次回のスクレイプで再追加されることがあります。
          </p>
          <b-checkbox v-model="deleteLinkedFiles" type="is-danger" :disabled="deleting">
            紐づくファイルもディスクから同時に削除する
            <span v-if="linkedFileCount > 0" class="has-text-danger has-text-weight-semibold">
              （{{ linkedFileCount }} 件）
            </span>
          </b-checkbox>
          <p v-if="!deleteLinkedFiles && linkedFileCount > 0" class="is-size-7 has-text-grey mt-2">
            ※ チェックを外したまま削除すると、ファイルは Unmatched（シーン削除済）として Files タブに残ります。
          </p>
        </section>
        <footer class="modal-card-foot is-justify-content-flex-end">
          <b-button :disabled="deleting" @click="showConfirmModal = false">キャンセル</b-button>
          <b-button type="is-danger" :loading="deleting" @click="confirmDelete">
            {{ deleteLinkedFiles && linkedFileCount > 0 ? 'シーンとファイルを削除' : 'シーンを削除' }}
          </b-button>
        </footer>
      </div>
    </b-modal>
  </span>
</template>

<script>
export default {
  name: 'DeleteButton',
  props: { item: Object },
  data () {
    return {
      showConfirmModal: false,
      deleteLinkedFiles: false,
      deleting: false
    }
  },
  computed: {
    buttonClass () {
      if (this.item.is_deleted || this.deleting) {
        return 'button is-loading is-dark is-small'
      }
      return 'button is-danger is-outlined is-small'
    },
    linkedFileCount () {
      if (this.item && Array.isArray(this.item.file)) {
        return this.item.file.length
      }
      return 0
    }
  },
  methods: {
    openConfirm () {
      this.deleteLinkedFiles = false
      this.showConfirmModal = true
    },
    async confirmDelete () {
      if (this.deleting) return
      this.deleting = true
      const currentToggle = this.item.is_deleted
      try {
        const result = await this.$store.dispatch('sceneList/deleteScene', {
          scene: this.item,
          deleteFiles: this.deleteLinkedFiles,
          skipConfirm: true
        })
        if (result) {
          this.item.is_deleted = !currentToggle
          this.showConfirmModal = false
          this.$emit('deleted')
          this.$store.commit('overlay/hideDetails')
        }
      } finally {
        this.deleting = false
      }
    }
  }
}
</script>

<style scoped>
.delete-button-wrap {
  display: inline-flex;
}
.delete-scene-confirm-card {
  z-index: 80;
}
</style>
