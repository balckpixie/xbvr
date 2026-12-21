<template>
  <div class="container">
    <b-loading :is-full-page="false" :active.sync="isLoading"></b-loading>
    <div class="content">
      <h3>Custom &gt; Actor 総合評価係数設定</h3>
      <hr />
      <p class="is-size-7 has-text-grey">
        使用する評価項目（顔・バスト・スタイル・色気・エロさ・推し度）を有効/無効で選択し、有効な項目の重み付け係数（合計100%）を設定します。<br />
        無効にした項目は Actor パネル・レーダーチャート・ランキング詳細タブでも非表示になります。<br />
        未評価（0）の項目がある場合は、有効かつ評価済み項目の係数比率で重みを再配分して加重平均（5点満点）を算出します。<br />
        設定を保存すると、既存すべての Actor の総合得点が新しい設定で自動再計算されます。
      </p>

      <div class="columns">
        <div class="column is-two-thirds">
          <section class="box">
            <div
              v-for="item in weightFields"
              :key="item.key"
              class="weight-row"
              :class="{ 'is-disabled': !enabled[item.key] }"
            >
              <b-checkbox
                v-model="enabled[item.key]"
                class="weight-check"
                @input="onToggleEnabled(item.key)"
              >
                <span class="weight-label">{{ item.label }}</span>
              </b-checkbox>
              <div class="weight-slider">
                <b-slider
                  v-model.number="weights[item.key]"
                  :min="0"
                  :max="100"
                  :step="5"
                  :tooltip="false"
                  :disabled="!enabled[item.key]"
                />
              </div>
              <div class="weight-input-wrap">
                <b-input
                  v-model.number="weights[item.key]"
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  size="is-small"
                  :disabled="!enabled[item.key]"
                />
                <span class="weight-unit">%</span>
              </div>
            </div>

            <div class="weight-summary">
              <span>有効項目 ({{ enabledKeys.length }}件) 合計:</span>
              <span
                class="tag is-medium"
                :class="isTotalValid ? 'is-success' : 'is-danger'"
              >
                {{ totalWeight }}%
              </span>
              <span v-if="enabledKeys.length === 0" class="has-text-danger is-size-7">
                少なくとも1つの項目を有効にしてください
              </span>
              <span v-else-if="!isTotalValid" class="has-text-danger is-size-7">
                有効項目の合計が 100% になるように調整してください（残り {{ 100 - totalWeight }}%）
              </span>
            </div>

            <hr />

            <b-field grouped>
              <b-button
                type="is-primary"
                :disabled="!isTotalValid || isSaving"
                :loading="isSaving"
                @click="saveSettings"
                style="margin-right: 0.75em"
              >
                Save settings
              </b-button>
              <b-button
                type="is-light"
                :disabled="enabledKeys.length === 0"
                @click="distributeEqually"
              >
                有効項目で均等配分
              </b-button>
            </b-field>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import ky from 'ky'

export default {
  name: 'CustomActorRating',
  data () {
    return {
      isLoading: true,
      isSaving: false,
      enabled: {
        face: true,
        bust: true,
        style: true,
        vibe: true,
        erotic: true,
        preference: true
      },
      weights: {
        face: 20,
        bust: 15,
        style: 20,
        vibe: 15,
        erotic: 15,
        preference: 15
      },
      weightFields: [
        { key: 'face', label: '顔' },
        { key: 'bust', label: 'バスト' },
        { key: 'style', label: 'スタイル' },
        { key: 'vibe', label: '色気' },
        { key: 'erotic', label: 'エロさ' },
        { key: 'preference', label: '推し度' }
      ]
    }
  },
  computed: {
    enabledKeys () {
      return this.weightFields
        .map(f => f.key)
        .filter(k => !!this.enabled[k])
    },
    totalWeight () {
      return this.enabledKeys.reduce((sum, k) => sum + (Number(this.weights[k]) || 0), 0)
    },
    isTotalValid () {
      return (
        this.enabledKeys.length > 0 &&
        this.totalWeight === 100 &&
        this.enabledKeys.every(k => {
          const v = Number(this.weights[k])
          return Number.isInteger(v) && v >= 0 && v <= 100
        })
      )
    }
  },
  async mounted () {
    await this.loadState()
  },
  methods: {
    async loadState () {
      this.isLoading = true
      try {
        const data = await ky.get('/api_custom/options/state').json()
        const w = data && data.config && data.config.custom && data.config.custom.actorRatingWeights
        const e = data && data.config && data.config.custom && data.config.custom.actorRatingEnabled
        if (e) {
          this.enabled = {
            face: e.face !== false,
            bust: e.bust !== false,
            style: e.style !== false,
            vibe: e.vibe !== false,
            erotic: e.erotic !== false,
            preference: e.preference !== false
          }
        }
        if (w) {
          this.weights = {
            face: Number(w.face) || 0,
            bust: Number(w.bust) || 0,
            style: Number(w.style) || 0,
            vibe: Number(w.vibe) || 0,
            erotic: Number(w.erotic) || 0,
            preference: Number(w.preference) || 0
          }
        }
      } finally {
        this.isLoading = false
      }
    },
    onToggleEnabled (key) {
      if (!this.enabled[key]) {
        this.$set(this.weights, key, 0)
      }
    },
    distributeEqually () {
      const keys = this.enabledKeys
      if (keys.length === 0) return
      const base = Math.floor(100 / keys.length)
      let rem = 100 - base * keys.length
      this.weightFields.forEach(f => {
        if (!this.enabled[f.key]) {
          this.$set(this.weights, f.key, 0)
        } else {
          const add = rem > 0 ? 1 : 0
          if (rem > 0) rem--
          this.$set(this.weights, f.key, base + add)
        }
      })
    },
    async saveSettings () {
      if (!this.isTotalValid) return
      this.isSaving = true
      try {
        const enabledPayload = {
          face: !!this.enabled.face,
          style: !!this.enabled.style,
          bust: !!this.enabled.bust,
          vibe: !!this.enabled.vibe,
          preference: !!this.enabled.preference,
          erotic: !!this.enabled.erotic
        }
        const weightsPayload = {
          face: enabledPayload.face ? (Number(this.weights.face) || 0) : 0,
          style: enabledPayload.style ? (Number(this.weights.style) || 0) : 0,
          bust: enabledPayload.bust ? (Number(this.weights.bust) || 0) : 0,
          vibe: enabledPayload.vibe ? (Number(this.weights.vibe) || 0) : 0,
          preference: enabledPayload.preference ? (Number(this.weights.preference) || 0) : 0,
          erotic: enabledPayload.erotic ? (Number(this.weights.erotic) || 0) : 0
        }
        const res = await ky.post('/api_custom/options/save', {
          json: {
            saveActorRatingSettings: true,
            actorRatingWeights: weightsPayload,
            actorRatingEnabled: enabledPayload
          }
        }).json()
        this.$store.commit('actorList/setRatingWeights', weightsPayload)
        this.$store.commit('actorList/setRatingEnabled', enabledPayload)
        const count = res && typeof res.recalculatedActors === 'number' ? res.recalculatedActors : 0
        this.$buefy.toast.open({
          message: `設定を保存し、${count}件のActorの総合得点を再計算しました`,
          type: 'is-success'
        })
      } catch (e) {
        this.$buefy.toast.open({
          message: '設定の保存に失敗しました（有効項目の合計が100%になっているか確認してください）',
          type: 'is-danger'
        })
      } finally {
        this.isSaving = false
      }
    }
  }
}
</script>

<style scoped>
.weight-row {
  display: flex;
  align-items: center;
  gap: 1rem;
  margin-bottom: 0.9rem;
}

.weight-row.is-disabled {
  opacity: 0.55;
}

.weight-check {
  width: 6.5rem;
  flex-shrink: 0;
}

.weight-label {
  font-weight: 600;
}

.weight-slider {
  flex: 1;
}

.weight-input-wrap {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  width: 5.5rem;
  flex-shrink: 0;
}

.weight-unit {
  font-weight: 600;
}

.weight-summary {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  margin-top: 1rem;
  font-weight: 600;
}
</style>
