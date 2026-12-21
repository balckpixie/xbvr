<template>
  <b-navbar :fixed-top="true" type="is-light">
    <template slot="brand">
      <b-navbar-item>
        <h1 class="title">XBVR <small>{{currentVersion}}</small></h1>
      </b-navbar-item>
    </template>
    <template slot="start">
      <b-navbar-item tag="router-link" :to="{ path: './' }">
        {{$t('Scenes')}}
      </b-navbar-item>
      <b-navbar-item tag="router-link" :to="{ path: './actors' }">
        {{$t('Actors')}}
      </b-navbar-item>
      <b-navbar-item tag="router-link" :to="{ path: './actors-collection' }">
        {{$t('Collection')}}
      </b-navbar-item>
      <b-navbar-item tag="router-link" :to="{ path: './files' }">
        {{$t('Files')}}
      </b-navbar-item>
      <b-navbar-item tag="router-link" :to="{ path: './heresphere-deletes' }">
        削除要求
      </b-navbar-item>
      <b-navbar-item href="/heresphere/menu">
        HereSphere
      </b-navbar-item>
      <b-navbar-item tag="router-link" :to="{ path: './options' }">
        {{$t('Options')}}
      </b-navbar-item>
      <b-navbar-item @click="$store.commit('overlay/showQuickFind')">
        {{$t('Quick find')}}
      </b-navbar-item>
    </template>
    <template slot="end">
      <b-navbar-item v-if="Object.keys(lastRescanMessage).length !== 0 || Object.keys(lastScrapeMessage).length !== 0">
        <table style="font-size:0.9em">
          <tr v-if="Object.keys(lastRescanMessage).length !== 0">
            <th><span :class="[lockRescan ? 'pulsate' : '']">{{$t('Files')}} →</span></th>
            <td>{{lastRescanMessage.message}}</td>
          </tr>
          <tr v-if="Object.keys(lastScrapeMessage).length !== 0">
            <th><span :class="[lockScrape ? 'pulsate' : '']">{{$t('Data')}} →</span></th>
            <td>{{lastScrapeMessage.message}}</td>
          </tr>
        </table>
      </b-navbar-item>

      <b-navbar-item tag="div" class="navbar-system-item">
        <b-dropdown position="is-bottom-left" aria-role="menu" trap-focus>
          <template #trigger>
            <b-button size="is-small" type="is-light" class="navbar-storage-btn" title="Storage 残容量">
              <b-icon pack="mdi" icon="harddisk" size="is-small" :type="storageIconType" />
              <span>{{ storageSummaryText }}</span>
            </b-button>
          </template>

          <b-dropdown-item custom aria-role="menuitem" class="storage-dropdown-content">
            <div class="is-flex is-justify-content-space-between is-align-items-center mb-2">
              <strong class="is-size-7">Storage 残容量</strong>
              <b-button size="is-small" type="is-text" @click.stop="fetchSystemStatus" :loading="isFetchingStatus" title="更新">
                <b-icon pack="mdi" icon="refresh" size="is-small" />
              </b-button>
            </div>
            <div v-if="localVolumes.length === 0" class="is-size-7 has-text-grey">
              Storage が設定されていません
            </div>
            <div v-else>
              <div v-for="vol in localVolumes" :key="vol.id" class="storage-volume-row">
                <div class="is-size-7 has-text-weight-semibold storage-volume-path" :title="vol.path">{{ vol.path }}</div>
                <template v-if="vol.isAvailable">
                  <div class="is-size-7 has-text-grey-dark">
                    空き {{ formatBytes(vol.freeBytes) }} / {{ formatBytes(vol.totalBytes) }}
                  </div>
                  <progress
                    class="progress is-small mb-1"
                    :class="progressClass(vol)"
                    :value="vol.totalBytes - vol.freeBytes"
                    :max="vol.totalBytes || 1"
                  ></progress>
                </template>
                <div v-else class="is-size-7 has-text-danger">
                  オフライン / アクセス不可
                </div>
              </div>
            </div>
          </b-dropdown-item>
        </b-dropdown>
      </b-navbar-item>

      <b-navbar-item tag="div" class="navbar-system-item">
        <div class="field has-addons mb-0">
          <p class="control">
            <b-button
              size="is-small"
              type="is-light"
              @click="fetchSystemStatus"
              :title="serverStatusTooltip"
              class="navbar-server-status-btn"
            >
              <span class="status-dot" :class="serverStatusDotClass"></span>
              <span>{{ serverStatus.name || 'Server' }}: {{ serverStatusText }}</span>
            </b-button>
          </p>
          <p class="control">
            <b-button
              size="is-small"
              :type="serverStatus.macAddress ? 'is-info is-light' : 'is-light'"
              :loading="isSendingWol || serverStatus.wolState === 'waking'"
              :disabled="!serverStatus.macAddress"
              @click="sendWol"
              :title="wolButtonTooltip"
            >
              <b-icon pack="mdi" icon="power" size="is-small" />
              <span>{{ serverStatus.wolState === 'waking' ? '起動中' : 'WOL' }}</span>
            </b-button>
          </p>
        </div>
      </b-navbar-item>
    </template>
  </b-navbar>
</template>

<script>
import ky from 'ky'
import prettyBytes from 'pretty-bytes'

export default {
  data () {
    return {
      currentVersion: '',
      latestVersion: '',
      serverStatus: {
        configured: false,
        name: 'Server',
        host: '',
        macAddress: '',
        statusPort: 0,
        status: 'unconfigured',
        wolState: 'idle',
        wolPacketsSent: 0,
        wolPingAttempts: 0,
        wolMessage: ''
      },
      storageVolumes: [],
      isFetchingStatus: false,
      isSendingWol: false,
      prevWolState: 'idle',
      statusPollTimer: null,
      fastPollTimer: null,
      fastPollRemaining: 0
    }
  },
  computed: {
    lockRescan () {
      return this.$store.state.messages.lockRescan
    },
    lastRescanMessage () {
      return this.$store.state.messages.lastRescanMessage
    },
    lockScrape () {
      return this.$store.state.messages.lockScrape
    },
    lastScrapeMessage () {
      return this.$store.state.messages.lastScrapeMessage
    },
    localVolumes () {
      return this.storageVolumes.filter(v => v.type === 'local')
    },
    uniqueAvailableVolumes () {
      const seen = new Set()
      const result = []
      for (const v of this.localVolumes) {
        if (!v.isAvailable) continue
        const key = `${v.totalBytes}:${v.freeBytes}`
        if (!seen.has(key)) {
          seen.add(key)
          result.push(v)
        }
      }
      return result
    },
    totalUniqueFreeBytes () {
      return this.uniqueAvailableVolumes.reduce((sum, v) => sum + (v.freeBytes || 0), 0)
    },
    storageSummaryText () {
      if (this.localVolumes.length === 0) {
        return '未設定'
      }
      if (this.uniqueAvailableVolumes.length === 0) {
        return 'オフライン'
      }
      return `空き ${this.formatBytes(this.totalUniqueFreeBytes)}`
    },
    storageIconType () {
      if (this.localVolumes.length === 0 || this.uniqueAvailableVolumes.length === 0) {
        return ''
      }
      const hasCritical = this.uniqueAvailableVolumes.some(v => v.freeBytes < 10 * 1024 * 1024 * 1024)
      if (hasCritical) return 'is-danger'
      const hasLow = this.uniqueAvailableVolumes.some(v => v.freeBytes < 50 * 1024 * 1024 * 1024)
      if (hasLow) return 'is-warning'
      return 'is-success'
    },
    serverStatusText () {
      if (this.serverStatus.wolState === 'waking') return '起動中...'
      if (this.serverStatus.status === 'online') return '稼働中'
      if (this.serverStatus.status === 'offline') return '停止中'
      return '未設定'
    },
    serverStatusDotClass () {
      if (this.serverStatus.wolState === 'waking') return 'is-waking'
      if (this.serverStatus.status === 'online') return 'is-online'
      if (this.serverStatus.status === 'offline') return 'is-offline'
      return 'is-unconfigured'
    },
    serverStatusTooltip () {
      if (!this.serverStatus.host) {
        return 'オプション > サーバ / WOL でホストを設定してください（クリックで更新）'
      }
      const portInfo = this.serverStatus.statusPort > 0 ? `:${this.serverStatus.statusPort}` : ' (Ping)'
      const base = `監視先: ${this.serverStatus.host}${portInfo}（クリックで更新）`
      if (this.serverStatus.wolMessage) {
        return `${base}\n${this.serverStatus.wolMessage}`
      }
      return base
    },
    wolButtonTooltip () {
      if (!this.serverStatus.macAddress) {
        return 'オプション > サーバ / WOL でMACアドレスを設定してください'
      }
      if (this.serverStatus.wolState === 'waking' && this.serverStatus.wolMessage) {
        return this.serverStatus.wolMessage
      }
      return `WOLで起動 (${this.serverStatus.macAddress}) ※複数回送信＋PING確認`
    }
  },
  methods: {
    formatBytes (bytes) {
      if (typeof bytes !== 'number' || isNaN(bytes)) return '0 B'
      return prettyBytes(bytes)
    },
    progressClass (vol) {
      if (!vol.totalBytes) return 'is-info'
      const freeRatio = vol.freeBytes / vol.totalBytes
      if (freeRatio < 0.05) return 'is-danger'
      if (freeRatio < 0.15) return 'is-warning'
      return 'is-success'
    },
    async fetchSystemStatus () {
      if (this.isFetchingStatus) return
      this.isFetchingStatus = true
      try {
        const data = await ky.get('/api_custom/server/status').json()
        if (data && data.server) {
          const nextWolState = data.server.wolState || 'idle'
          if (this.prevWolState === 'waking' && nextWolState === 'online') {
            this.$buefy.toast.open({
              message: data.server.wolMessage || 'サーバの起動をPINGで確認しました',
              type: 'is-success',
              duration: 5000
            })
          } else if (this.prevWolState === 'waking' && nextWolState === 'timeout') {
            this.$buefy.toast.open({
              message: data.server.wolMessage || 'PINGによる起動確認がタイムアウトしました',
              type: 'is-warning',
              duration: 6000
            })
          }
          this.prevWolState = nextWolState
          this.serverStatus = Object.assign({
            wolState: 'idle',
            wolPacketsSent: 0,
            wolPingAttempts: 0,
            wolMessage: ''
          }, data.server)
        }
        if (data && Array.isArray(data.storage)) {
          this.storageVolumes = data.storage
        }
      } catch (_) {
        // Ignore transient polling errors
      } finally {
        this.isFetchingStatus = false
      }
    },
    async sendWol () {
      if (this.isSendingWol) return
      this.isSendingWol = true
      try {
        const res = await ky.post('/api_custom/server/wol', { json: {} }).json()
        if (res && res.wolState === 'waking') {
          this.prevWolState = 'waking'
          this.serverStatus = Object.assign({}, this.serverStatus, {
            wolState: 'waking',
            wolPacketsSent: res.packetsSent || 0,
            wolMessage: res.message || ''
          })
        }
        this.$buefy.toast.open({
          message: (res && res.message) || 'WOLマジックパケットを送信しました',
          type: 'is-info',
          duration: 4000
        })
        this.startFastPoll()
      } catch (e) {
        let msg = 'WOLの送信に失敗しました'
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
        this.isSendingWol = false
      }
    },
    startFastPoll () {
      if (this.fastPollTimer) {
        clearInterval(this.fastPollTimer)
      }
      this.fastPollRemaining = 25
      this.fastPollTimer = setInterval(async () => {
        await this.fetchSystemStatus()
        this.fastPollRemaining -= 1
        const doneWaking = this.serverStatus.wolState !== 'waking'
        if (this.fastPollRemaining <= 0 || (doneWaking && (this.serverStatus.status === 'online' || this.serverStatus.wolState === 'timeout'))) {
          clearInterval(this.fastPollTimer)
          this.fastPollTimer = null
        }
      }, 3000)
    }
  },
  mounted () {
    ky.get('/api/options/version-check').json().then(data => {
      this.currentVersion = data.current_version
      this.latestVersion = data.latest_version

      if (data.update_notify && this.currentVersion !== 'CURRENT') {
        this.$buefy.snackbar.open({
          message: `Version ${this.latestVersion} available!`,
          type: 'is-warning',
          position: 'is-bottom-right',
          actionText: this.$t('Download now'),
          indefinite: true,
          onAction: () => {
            window.location = 'https://github.com/xbapps/xbvr/releases'
          }
        })
      }
    })

    this.fetchSystemStatus()
    this.statusPollTimer = setInterval(this.fetchSystemStatus, 15000)
    this.$root.$on('custom-server-updated', this.fetchSystemStatus)
    this.$root.$on('custom-server-wol-started', this.startFastPoll)
  },
  beforeDestroy () {
    if (this.statusPollTimer) {
      clearInterval(this.statusPollTimer)
    }
    if (this.fastPollTimer) {
      clearInterval(this.fastPollTimer)
    }
    this.$root.$off('custom-server-updated', this.fetchSystemStatus)
    this.$root.$off('custom-server-wol-started', this.startFastPoll)
  }
}
</script>

<style scoped>
  h1 {
    display: flex;
    align-items: center;
  }

  h1 small {
    font-size: 0.5em;
    margin-left: 0.5em;
    opacity: 0.5;
  }

  th {
    padding-right: 1em;
  }

  .pulsate {
    -webkit-animation: pulsate 0.5s linear;
    -webkit-animation-iteration-count: infinite;
    opacity: 0.5;
  }

  @-webkit-keyframes pulsate {
    0% {
      opacity: 0.5;
    }
    50% {
      opacity: 1.0;
    }
    100% {
      opacity: 0.5;
    }
  }

  .navbar-system-item {
    padding-left: 0.35rem;
    padding-right: 0.35rem;
  }

  .navbar-storage-btn,
  .navbar-server-status-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35em;
  }

  .status-dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background-color: #b5b5b5;
  }

  .status-dot.is-online {
    background-color: #48c774;
    box-shadow: 0 0 4px rgba(72, 199, 116, 0.7);
  }

  .status-dot.is-offline {
    background-color: #f14668;
  }

  .status-dot.is-waking {
    background-color: #ffdd57;
    box-shadow: 0 0 6px rgba(255, 221, 87, 0.85);
    animation: pulse 1s infinite;
  }

  .status-dot.is-unconfigured {
    background-color: #b5b5b5;
  }

  .storage-dropdown-content {
    min-width: 280px;
    max-width: 380px;
  }

  .storage-volume-row {
    padding: 0.35rem 0;
    border-top: 1px solid #f0f0f0;
  }

  .storage-volume-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
