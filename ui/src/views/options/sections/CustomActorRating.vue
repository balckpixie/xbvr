<template>
  <div class="container">
    <b-loading :is-full-page="false" :active.sync="isLoading"></b-loading>
    <div class="content">
      <h3>Custom &gt; Actor 総合評価係数設定</h3>
      <hr />
      <p class="is-size-7 has-text-grey">
        6つの評価項目（顔・スタイル・胸・色気・推し度・エロさ）に対する総合得点の重み付け係数（%）を設定します。<br />
        未評価（0）の項目がある場合は、評価済み項目の係数比率で重みを再配分して加重平均（5点満点）を算出します。<br />
        設定を保存すると、既存すべての Actor の総合得点が新しい係数で自動再計算されます。
      </p>

      <div class="columns">
        <div class="column is-two-thirds">
          <section class="box">
            <div v-for="item in weightFields" :key="item.key" class="weight-row">
              <label class="weight-label">{{ item.label }}</label>
              <div class="weight-slider">
                <b-slider
                  v-model.number="weights[item.key]"
                  :min="0"
                  :max="100"
                  :step="5"
                  :tooltip="false"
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
                />
                <span class="weight-unit">%</span>
              </div>
            </div>

            <div class="weight-summary">
              <span>合計:</span>
              <span
                class="tag is-medium"
                :class="isTotalValid ? 'is-success' : 'is-danger'"
              >
                {{ totalWeight }}%
              </span>
              <span v-if="!isTotalValid" class="has-text-danger is-size-7">
                合計が 100% になるように調整してください（残り {{ 100 - totalWeight }}%）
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
              <b-button type="is-light" @click="resetEqual">
                標準配分に戻す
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
      weights: {
        face: 20,
        style: 20,
        bust: 15,
        vibe: 15,
        preference: 15,
        erotic: 15
      },
      weightFields: [
        { key: 'face', label: '顔' },
        { key: 'style', label: 'スタイル' },
        { key: 'bust', label: '胸' },
        { key: 'vibe', label: '色気' },
        { key: 'preference', label: '推し度' },
        { key: 'erotic', label: 'エロさ' }
      ]
    }
  },
  computed: {
    totalWeight () {
      return (
        (Number(this.weights.face) || 0) +
        (Number(this.weights.style) || 0) +
        (Number(this.weights.bust) || 0) +
        (Number(this.weights.vibe) || 0) +
        (Number(this.weights.preference) || 0) +
        (Number(this.weights.erotic) || 0)
      )
    },
    isTotalValid () {
      return (
        this.totalWeight === 100 &&
        ['face', 'style', 'bust', 'vibe', 'preference', 'erotic'].every(k => {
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
        if (w) {
          this.weights = {
            face: Number(w.face) || 0,
            style: Number(w.style) || 0,
            bust: Number(w.bust) || 0,
            vibe: Number(w.vibe) || 0,
            preference: Number(w.preference) || 0,
            erotic: Number(w.erotic) || 0
          }
        }
      } finally {
        this.isLoading = false
      }
    },
    resetEqual () {
      this.weights = {
        face: 20,
        style: 20,
        bust: 15,
        vibe: 15,
        preference: 15,
        erotic: 15
      }
    },
    async saveSettings () {
      if (!this.isTotalValid) return
      this.isSaving = true
      try {
        const payload = {
          face: Number(this.weights.face) || 0,
          style: Number(this.weights.style) || 0,
          bust: Number(this.weights.bust) || 0,
          vibe: Number(this.weights.vibe) || 0,
          preference: Number(this.weights.preference) || 0,
          erotic: Number(this.weights.erotic) || 0
        }
        const res = await ky.post('/api_custom/options/save', {
          json: {
            saveActorRatingSettings: true,
            actorRatingWeights: payload
          }
        }).json()
        this.$store.commit('actorList/setRatingWeights', payload)
        const count = res && typeof res.recalculatedActors === 'number' ? res.recalculatedActors : 0
        this.$buefy.toast.open({
          message: `係数を保存し、${count}件のActorの総合得点を再計算しました`,
          type: 'is-success'
        })
      } catch (e) {
        this.$buefy.toast.open({
          message: '設定の保存に失敗しました（合計100%になっているか確認してください）',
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

.weight-label {
  width: 5.5rem;
  font-weight: 600;
  flex-shrink: 0;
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
