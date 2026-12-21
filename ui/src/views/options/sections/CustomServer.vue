<template>
  <div class="container">
    <b-loading :is-full-page="false" :active.sync="isLoading"></b-loading>
    <div class="content">
      <h3>Custom &gt; サーバ / WOL 設定</h3>
      <hr/>
      <div class="columns">
        <div class="column">
          <section>
            <b-field label="サーバ表示名" label-position="on-border">
              <b-input
                v-model="serverName"
                placeholder="Server (タイトルバーに表示する名前)"
              />
            </b-field>

            <b-field label="MACアドレス (Wake-on-LAN)" label-position="on-border">
              <b-input
                v-model="macAddress"
                placeholder="AA:BB:CC:DD:EE:FF"
              />
            </b-field>

            <div class="columns">
              <div class="column is-8">
                <b-field label="ブロードキャストアドレス" label-position="on-border">
                  <b-input
                    v-model="broadcastAddress"
                    placeholder="255.255.255.255"
                  />
                </b-field>
              </div>
              <div class="column is-4">
                <b-field label="WOLポート" label-position="on-border">
                  <b-input
                    v-model.number="wolPort"
                    type="number"
                    min="1"
                    max="65535"
                    placeholder="9"
                  />
                </b-field>
              </div>
            </div>

            <div class="columns">
              <div class="column is-8">
                <b-field label="ホスト / IPアドレス (起動ステータス確認用)" label-position="on-border">
                  <b-input
                    v-model="host"
                    placeholder="192.168.1.100"
                  />
                </b-field>
              </div>
              <div class="column is-4">
                <b-field label="監視ポート (0でPing)" label-position="on-border">
                  <b-input
                    v-model.number="statusPort"
                    type="number"
                    min="0"
                    max="65535"
                    placeholder="0"
                  />
                </b-field>
              </div>
            </div>

            <hr/>
            <b-field grouped>
              <b-button type="is-primary" @click="saveSettings" style="margin-right:1em">Save settings</b-button>
              <b-button type="is-info is-outlined" @click="testWol" :disabled="!macAddress.trim()">WOLテスト送信</b-button>
            </b-field>
          </section>
          <hr/>
          <section>
            <p class="is-size-7 has-text-grey">
              タイトルバーのWOL起動ボタンと起動ステータス表示に使用します。<br/>
              ・MACアドレスを登録するとタイトルバーからWOLマジックパケットを複数回送信できます（例: <code>AA:BB:CC:DD:EE:FF</code>）。<br/>
              ・ホスト / IPアドレスを登録すると起動ステータス（オンライン / オフライン）を監視し、WOL送信後に PING で起動確認および未応答時の自動再送（最大60秒）を行います。<br/>
              ・監視ポートに <code>0</code> を指定した場合は ICMP Ping で確認し、<code>445</code> (SMB) や <code>22</code> (SSH) 等を指定した場合は TCP 接続で確認します。
            </p>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import ky from 'ky'

export default {
  name: 'CustomServer',
  data () {
    return {
      isLoading: true,
      serverName: 'Server',
      macAddress: '',
      broadcastAddress: '255.255.255.255',
      wolPort: 9,
      host: '',
      statusPort: 0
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
        const sc = data && data.config && data.config.custom && data.config.custom.serverControl
        if (sc) {
          this.serverName = sc.serverName || 'Server'
          this.macAddress = sc.macAddress || ''
          this.broadcastAddress = sc.broadcastAddress || '255.255.255.255'
          this.wolPort = sc.wolPort > 0 ? sc.wolPort : 9
          this.host = sc.host || ''
          this.statusPort = sc.statusPort >= 0 ? sc.statusPort : 0
        }
      } finally {
        this.isLoading = false
      }
    },
    async saveSettings () {
      this.isLoading = true
      try {
        await ky.post('/api_custom/options/save', {
          json: {
            saveServerSettings: true,
            serverControl: {
              serverName: this.serverName,
              macAddress: this.macAddress,
              broadcastAddress: this.broadcastAddress,
              wolPort: Number(this.wolPort) || 9,
              host: this.host,
              statusPort: Number(this.statusPort) || 0
            }
          }
        }).json()
        this.$root.$emit('custom-server-updated')
        this.$buefy.toast.open({ message: 'サーバ / WOL 設定を保存しました', type: 'is-success' })
      } catch (e) {
        let msg = '設定の保存に失敗しました'
        if (e.response) {
          try {
            const errData = await e.response.json()
            if (errData && errData.error) {
              msg = errData.error
            }
          } catch (_) {}
        }
        this.$buefy.toast.open({ message: msg, type: 'is-danger' })
      } finally {
        this.isLoading = false
      }
    },
    async testWol () {
      this.isLoading = true
      try {
        const res = await ky.post('/api_custom/server/wol', {
          json: {
            macAddress: this.macAddress,
            broadcastAddress: this.broadcastAddress,
            wolPort: Number(this.wolPort) || 9,
            host: this.host
          }
        }).json()
        this.$buefy.toast.open({ message: res.message || 'WOLマジックパケットを送信しました', type: 'is-info', duration: 4000 })
        if (res && res.wolState === 'waking') {
          this.$root.$emit('custom-server-wol-started')
        }
      } catch (e) {
        let msg = 'WOL送信に失敗しました'
        if (e.response) {
          try {
            const errData = await e.response.json()
            if (errData && errData.error) {
              msg = errData.error
            } else {
              msg = `${msg} (HTTP ${e.response.status})`
            }
          } catch (_) {
            msg = `${msg} (HTTP ${e.response.status})`
          }
        }
        this.$buefy.toast.open({ message: msg, type: 'is-danger' })
      } finally {
        this.isLoading = false
      }
    }
  }
}
</script>
