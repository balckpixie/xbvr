<template>
  <div v-if="active" class="modal is-active batch-match-modal">
    <div class="modal-background" @click="close"></div>
    <div class="modal-card batch-match-card">
      <header class="modal-card-head">
        <div class="batch-head-left">
          <p class="modal-card-title">一括マッチング（未マッチ動画）</p>
          <span class="tag is-info is-light" v-if="!loadingFiles">
            対象動画: {{ rows.length }} 件
          </span>
          <span class="tag is-success is-light" v-if="!loadingFiles">
            Assign対象: {{ eligibleRows.length }} 件
          </span>
          <span class="tag is-warning is-light" v-if="!loadingFiles && pendingScrapeIds.length > 0">
            JAVR未検索ID: {{ pendingScrapeIds.length }} 件
          </span>
        </div>
        <button class="delete" aria-label="close" :disabled="isBusy" @click="close"></button>
      </header>

      <section class="modal-card-body batch-match-body">
        <!-- コントロールバー -->
        <div class="batch-toolbar box">
          <div class="batch-toolbar-row">
            <!-- Score スライダー -->
            <div class="batch-score-control">
              <div class="batch-score-header">
                <label class="label is-small mb-0">最低 Score 閾値: <strong>{{ minScore }}%</strong></label>
                <b-checkbox v-model="alwaysAllowExactId" size="is-small" class="ml-3">
                  ID完全一致はScore不問
                </b-checkbox>
              </div>
              <b-slider
                v-model="minScore"
                :min="0"
                :max="100"
                :step="5"
                size="is-small"
                type="is-info"
                :tooltip="false"
              />
            </div>

            <!-- JAVR スクレイパー選択 & 一括 Scrape -->
            <div class="batch-javr-control">
              <label class="label is-small mb-1">未ヒット時の JAVR Scrape</label>
              <b-field grouped>
                <b-select v-model="javrScraper" size="is-small" :disabled="isBusy">
                  <option value="dmm">DMM(FANZA)</option>
                  <option value="javdatabase">javdatabase.com</option>
                  <option value="r18d">r18.dev</option>
                  <option value="javlibrary">javlibrary.com</option>
                  <option value="javlibraryjp">javlibrary.com(JP)</option>
                  <option value="javland">jav.land</option>
                  <option value="javlandjp">jav.land(JP)</option>
                </b-select>
                <b-button
                  v-if="!scraping"
                  size="is-small"
                  type="is-warning"
                  icon-pack="mdi"
                  icon-left="cloud-download-outline"
                  :disabled="isBusy || pendingScrapeIds.length === 0"
                  @click="runBatchJavrScrape"
                >
                  未ヒット分をJAVR検索 ({{ pendingScrapeIds.length }}件)
                </b-button>
                <b-button
                  v-else
                  size="is-small"
                  type="is-danger"
                  icon-pack="mdi"
                  icon-left="stop"
                  @click="stopScrape"
                >
                  検索を中断
                </b-button>
              </b-field>
            </div>
          </div>

          <!-- フィルタピル & 進捗 -->
          <div class="batch-toolbar-sub">
            <div class="buttons has-addons mb-0">
              <button
                type="button"
                class="button is-small"
                :class="viewFilter === 'all' ? 'is-info is-selected' : ''"
                @click="viewFilter = 'all'"
              >
                すべて ({{ rows.length }})
              </button>
              <button
                type="button"
                class="button is-small"
                :class="viewFilter === 'eligible' ? 'is-success is-selected' : ''"
                @click="viewFilter = 'eligible'"
              >
                Assign対象 ({{ eligibleRows.length }})
              </button>
              <button
                type="button"
                class="button is-small"
                :class="viewFilter === 'low_score' ? 'is-warning is-selected' : ''"
                @click="viewFilter = 'low_score'"
              >
                Score不足 ({{ lowScoreCount }})
              </button>
              <button
                type="button"
                class="button is-small"
                :class="viewFilter === 'unmatched' ? 'is-danger is-selected' : ''"
                @click="viewFilter = 'unmatched'"
              >
                未検出 ({{ unmatchedCount }})
              </button>
            </div>

            <div class="batch-progress-text" v-if="statusMessage">
              <b-icon v-if="isBusy" pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
              <span>{{ statusMessage }}</span>
            </div>
          </div>
        </div>

        <!-- 読み込み中 / 空 -->
        <div v-if="loadingFiles" class="has-text-centered py-6">
          <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-medium" />
          <p class="mt-2">未マッチ動画ファイルを読み込み中...</p>
        </div>

        <div v-else-if="rows.length === 0" class="has-text-centered py-6 has-text-grey">
          <p>現在の絞り込み条件に該当する未マッチの動画ファイルはありません。</p>
        </div>

        <!-- 一覧テーブル -->
        <div v-else class="batch-table-wrap">
          <table class="table is-fullwidth is-striped is-hoverable is-narrow batch-table">
            <thead>
              <tr>
                <th style="min-width: 240px;">ファイル名</th>
                <th style="width: 125px; white-space: nowrap;">CreatedDate</th>
                <th style="width: 190px;">Search用ID</th>
                <th style="width: 100px;">Image</th>
                <th style="min-width: 160px;">ID / 状態</th>
                <th style="width: 105px; white-space: nowrap;">ReleaseDate</th>
                <th style="width: 120px;">Score</th>
                <th style="width: 82px; text-align: center; white-space: nowrap;">
                  <label class="checkbox is-size-7">
                    <input
                      type="checkbox"
                      :checked="allExcluded"
                      :disabled="isBusy || filteredRows.length === 0"
                      @change="toggleExcludeAll($event.target.checked)"
                    />
                    除外
                  </label>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in filteredRows"
                :key="row.file.id"
                :class="{
                  'is-row-excluded': row.excluded,
                  'is-row-low-score': !row.excluded && row.matchedScene && !isScoreAccepted(row),
                  'is-row-assigned': row.assigned
                }"
              >
                <td class="batch-filename-cell">
                  <div class="batch-filename" :title="row.file.filename">{{ row.file.filename }}</div>
                  <div class="batch-filepath" :title="row.file.path">{{ row.file.path }}</div>
                  <div
                    v-if="row.matchedScene && row.matchedScene.scene_id"
                    class="batch-renamed-preview"
                    :class="{ 'is-unchanged': getRenamedFilename(row) === row.file.filename }"
                    :title="`変更後: ${getRenamedFilename(row)}`"
                  >
                    <b-icon pack="mdi" icon="arrow-right-bottom" size="is-small" class="batch-renamed-icon" />
                    <span>{{ getRenamedFilename(row) }}</span>
                  </div>
                </td>
                <td style="white-space: nowrap; font-size: 0.82rem;">
                  {{ formatDateTime(row.file.created_time) }}
                </td>
                <td>
                  <div class="field has-addons mb-0">
                    <div class="control is-expanded">
                      <input
                        v-model="row.queryString"
                        type="text"
                        class="input is-small"
                        placeholder="Search ID"
                        :disabled="isBusy || row.assigned"
                        @keyup.enter="reSearchRow(row)"
                      />
                    </div>
                    <div class="control">
                      <button
                        type="button"
                        class="button is-small is-light"
                        title="このIDで再検索"
                        :disabled="isBusy || row.searching || row.assigned"
                        @click="reSearchRow(row)"
                      >
                        <b-icon pack="mdi" :icon="row.searching ? 'loading' : 'magnify'" :custom-class="row.searching ? 'mdi-spin' : ''" size="is-small" />
                      </button>
                    </div>
                  </div>
                </td>
                <td>
                  <img
                    v-if="row.matchedScene && row.matchedScene.cover_url"
                    :src="getImageURL(row.matchedScene.cover_url)"
                    class="batch-thumb"
                    alt=""
                  />
                  <span v-else class="has-text-grey-light is-size-7">-</span>
                </td>
                <td>
                  <div v-if="row.searching || row.scraping" class="is-size-7 has-text-info">
                    <b-icon pack="mdi" icon="loading" custom-class="mdi-spin" size="is-small" />
                    {{ row.scraping ? 'JAVR検索中...' : '検索中...' }}
                  </div>
                  <template v-else-if="row.assigned">
                    <span class="tag is-success is-small">Assign済</span>
                    <div class="is-size-7 mt-1" v-if="row.matchedScene">{{ row.matchedScene.scene_id }}</div>
                  </template>
                  <template v-else-if="row.matchedScene">
                    <div class="has-text-weight-semibold is-size-7 batch-scene-id">
                      {{ row.matchedScene.scene_id }}
                    </div>
                    <div class="mt-1">
                      <span v-if="row.matchType === 'exact'" class="tag is-success is-light is-small">ID一致</span>
                      <span v-else-if="isScoreAccepted(row)" class="tag is-info is-light is-small">Score一致</span>
                      <span v-else class="tag is-warning is-light is-small">Score不足</span>
                      <span v-if="row.scraped" class="tag is-light is-small ml-1">JAVR済</span>
                    </div>
                  </template>
                  <template v-else>
                    <span class="tag is-light is-small has-text-grey">未検出</span>
                    <span v-if="row.scraped" class="tag is-light is-small ml-1">JAVR済</span>
                  </template>
                </td>
                <td style="white-space: nowrap; font-size: 0.82rem;">
                  {{ row.matchedScene && row.matchedScene.release_date ? formatDate(row.matchedScene.release_date) : '-' }}
                </td>
                <td>
                  <template v-if="row.matchedScene">
                    <b-progress
                      :value="row.scorePct"
                      :type="isScoreAccepted(row) ? 'is-success' : 'is-warning'"
                      size="is-small"
                      show-value
                      class="mb-0"
                    >
                      {{ row.scorePct }}%
                    </b-progress>
                  </template>
                  <span v-else class="has-text-grey-light is-size-7">-</span>
                </td>
                <td style="text-align: center;">
                  <input
                    v-model="row.excluded"
                    type="checkbox"
                    :disabled="isBusy || row.assigned"
                    title="マッチ除外"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <footer class="modal-card-foot batch-modal-foot">
        <div class="is-size-7 has-text-grey">
          除外チェックが ON・未検出・Score不足の動画は一括 Assign 対象外です。
        </div>
        <div class="buttons mb-0">
          <b-button :disabled="isBusy" @click="close">閉じる</b-button>
          <b-button
            type="is-primary"
            icon-pack="mdi"
            icon-left="check-all"
            :loading="assigning"
            :disabled="isBusy || eligibleRows.length === 0"
            @click="runBatchAssign"
          >
            一括 Assign ({{ eligibleRows.length }}件)
          </b-button>
        </div>
      </footer>
    </div>
  </div>
</template>

<script>
import ky from 'ky'
import { format, parseISO } from 'date-fns'

const COMMON_WORDS = [
  '180', '180x180', '2880x1440', '3d', '3dh', '3dv', '30fps', '30m', '360',
  '3840x1920', '4k', '5k', '5400x2700', '60fps', '6k', '7k', '7680x3840',
  '8k', 'fb360', 'fisheye190', 'funscript', 'cmscript', 'h264', 'h265', 'hevc', 'hq', 'hsp', 'lq', 'lr',
  'mkv', 'mkx200', 'mkx220', 'mono', 'mp4', 'oculus', 'oculus5k',
  'oculusrift', 'original', 'rf52', 'smartphone', 'srt', 'ssa', 'tb', 'uhq', 'vrca220', 'vp9'
]

function extractDVDID (filename) {
  if (!filename) return null
  const regex = /([a-zA-Z]{2,6})-?(\d{2,6})/
  const match = filename.match(regex)
  if (!match) return null
  const firstPart = match[1]
  let secondPart = match[2]
  if (secondPart.length >= 4 && secondPart.startsWith('0')) {
    secondPart = secondPart.replace(/^0+/, '')
  }
  if (secondPart.length < 3) {
    secondPart = secondPart.padStart(3, '0')
  }
  return `${firstPart}-${secondPart}`
}

function buildFallbackQuery (filename) {
  const isNotCommonWord = word => !COMMON_WORDS.includes(word.toLowerCase()) && !/^[0-9]+p$/.test(word)
  return String(filename || '')
    .replace(/\.|_|\+|-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(isNotCommonWord)
    .join(' ')
    .replace(/ s /g, "'s ")
}

function normalizeId (str) {
  return String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

const ALLOWED_RENAME_SUFFIXES = new Set([
  'sbs', 'lr', 'ou', 'tb', 'rl', 'bt',
  'lrf', 'tbf', 'rlf', 'btf',
  '180', '360', '180f', '360eac',
  'fisheye', 'fisheye190', 'rf52',
  'alpha'
])

function splitFilenameExt (filename) {
  const s = String(filename || '')
  const dotIdx = s.lastIndexOf('.')
  if (dotIdx <= 0) {
    return { base: s, ext: '' }
  }
  return { base: s.slice(0, dotIdx), ext: s.slice(dotIdx) }
}

function getSceneNoFromBase (input) {
  if (!input) return ''
  // ① 明示的なパート表記 (例: 489155.com@SIVR-530.PART1_8K -> "1")
  const mPart = input.match(/(?:^|[\s._-])(?:part|pt|cd|disc|disk)[\s._-]*(\d{1,2})(?:$|[\s._-])/i)
  if (mPart && mPart[1]) {
    return mPart[1].replace(/^0+/, '') || ''
  }
  // ② ハイフン付き品番の直後の枝番 (例: IPVR-001-1 -> "1")
  const mHyphen = input.match(/[a-zA-Z]{2,8}-\d{2,6}[-_.]([a-zA-Z0-9])(?:$|[\s._-])/i)
  if (mHyphen && mHyphen[1]) {
    return mHyphen[1]
  }
  // ③ ハイフンなし品番の直後の _数字 (例: 4k2.com@juvr00208_3_8k -> "3")
  const mCompact = input.match(/[a-zA-Z]{2,8}\d{3,6}_(\d{1,2})(?:$|[\s._-])/i)
  if (mCompact && mCompact[1]) {
    return mCompact[1].replace(/^0+/, '') || ''
  }
  // ④ 品番の末尾数字そのものではない場合のみ、末尾1文字の数字を返す
  if (!/[a-zA-Z]{2,8}-?\d{2,6}$/i.test(input)) {
    const lastChar = input.slice(-1)
    if (/^\d$/.test(lastChar)) {
      return lastChar
    }
  }
  return ''
}

function computeRenamedFilename (filename, sceneId) {
  if (!filename || !sceneId) return ''
  const { base, ext } = splitFilenameExt(filename)
  let sceneNo = getSceneNoFromBase(base)
  if (sceneNo) {
    sceneNo = '-' + sceneNo
  }

  let suffix = ''
  const underIdx = base.indexOf('_')
  if (underIdx !== -1) {
    const parts = base.slice(underIdx + 1).split('_')
    const validParts = parts.filter(p => ALLOWED_RENAME_SUFFIXES.has(p.toLowerCase()))
    if (validParts.length > 0) {
      suffix = '_' + validParts.join('_')
    }
  }

  const raw = `${sceneId}${sceneNo}${suffix}${ext}`.replace(/[\\/:*?"<>|]/g, '-')
  const splitOut = splitFilenameExt(raw)
  let nameOnly = splitOut.base
  let outExt = splitOut.ext
  const maxBaseLen = 90 - 4
  const chars = Array.from(nameOnly)
  if (chars.length > maxBaseLen) {
    nameOnly = chars.slice(0, maxBaseLen).join('')
  }
  if (!outExt) {
    outExt = '.mp4'
  }
  return nameOnly + outExt
}

export default {
  name: 'BatchSceneMatch',
  props: {
    active: {
      type: Boolean,
      default: false
    }
  },
  data () {
    return {
      rows: [],
      loadingFiles: false,
      searchingAll: false,
      scraping: false,
      scrapeCancelled: false,
      assigning: false,
      minScore: 50,
      alwaysAllowExactId: true,
      javrScraper: 'dmm',
      viewFilter: 'all',
      statusMessage: '',
      scrapedIds: {}
    }
  },
  computed: {
    isBusy () {
      return this.loadingFiles || this.searchingAll || this.scraping || this.assigning
    },
    eligibleRows () {
      return this.rows.filter(r => this.isRowEligible(r))
    },
    lowScoreCount () {
      return this.rows.filter(r => !r.assigned && r.matchedScene && !this.isScoreAccepted(r)).length
    },
    unmatchedCount () {
      return this.rows.filter(r => !r.assigned && !r.matchedScene).length
    },
    filteredRows () {
      if (this.viewFilter === 'eligible') {
        return this.rows.filter(r => this.isRowEligible(r))
      }
      if (this.viewFilter === 'low_score') {
        return this.rows.filter(r => !r.assigned && r.matchedScene && !this.isScoreAccepted(r))
      }
      if (this.viewFilter === 'unmatched') {
        return this.rows.filter(r => !r.assigned && !r.matchedScene)
      }
      return this.rows
    },
    allExcluded () {
      const target = this.filteredRows.filter(r => !r.assigned)
      return target.length > 0 && target.every(r => r.excluded)
    },
    pendingScrapeIds () {
      const seen = new Set()
      const ids = []
      for (const row of this.rows) {
        if (row.assigned || row.excluded) continue
        if (row.matchedScene && this.isScoreAccepted(row)) continue
        const candidateId = extractDVDID(row.queryString) || row.dvdId
        if (!candidateId) continue
        const norm = normalizeId(candidateId)
        if (!norm || this.scrapedIds[norm] || seen.has(norm)) continue
        seen.add(norm)
        ids.push({ norm, query: candidateId.toUpperCase() })
      }
      return ids
    }
  },
  watch: {
    active (val) {
      if (val) {
        this.initModal()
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
    formatDate (val) {
      if (!val) return '-'
      try {
        return format(parseISO(val), 'yyyy-MM-dd')
      } catch (_) {
        return val
      }
    },
    getImageURL (u) {
      if (!u) return ''
      if (u.startsWith('http')) {
        return '/img/120x/' + u.replace('://', ':/')
      }
      return u
    },
    getRenamedFilename (row) {
      if (!row || !row.file || !row.matchedScene || !row.matchedScene.scene_id) return ''
      return computeRenamedFilename(row.file.filename, row.matchedScene.scene_id)
    },
    isScoreAccepted (row) {
      if (!row || !row.matchedScene) return false
      if (this.alwaysAllowExactId && row.matchType === 'exact') return true
      return row.scorePct >= this.minScore
    },
    isRowEligible (row) {
      if (!row || row.excluded || row.assigned || !row.matchedScene) return false
      return this.isScoreAccepted(row)
    },
    toggleExcludeAll (checked) {
      this.filteredRows.forEach(r => {
        if (!r.assigned) r.excluded = checked
      })
    },
    async initModal () {
      this.rows = []
      this.scrapedIds = {}
      this.viewFilter = 'all'
      this.statusMessage = ''
      this.scrapeCancelled = false
      this.loadingFiles = true

      try {
        const filters = Object.assign({}, this.$store.state.files.filters, {
          state: 'unmatched'
        })
        const data = await ky.post('/api/files/list', { json: filters, timeout: 60000 }).json()
        const videoFiles = (Array.isArray(data) ? data : []).filter(f => f && f.type === 'video' && (!f.scene_id || f.scene_id === 0))
        this.rows = videoFiles.map(file => {
          const dvdId = extractDVDID(file.filename)
          const queryString = dvdId ? dvdId.toUpperCase() : buildFallbackQuery(file.filename)
          return {
            file,
            dvdId: dvdId ? dvdId.toUpperCase() : null,
            queryString,
            matchedScene: null,
            matchType: null, // 'exact' | 'score'
            scorePct: 0,
            excluded: false,
            searching: false,
            scraping: false,
            scraped: false,
            assigned: false
          }
        })
      } catch (err) {
        console.error('Failed to load unmatched files:', err)
        this.$buefy.toast.open({ message: '未マッチファイルの取得に失敗しました', type: 'is-danger' })
      } finally {
        this.loadingFiles = false
      }

      if (this.rows.length > 0) {
        await this.searchAllRows()
      }
    },
    pickBestScene (scenes, row) {
      if (!Array.isArray(scenes) || scenes.length === 0) {
        return { scene: null, matchType: null, scorePct: 0 }
      }
      const targetId = extractDVDID(row.queryString) || row.dvdId
      const normTarget = targetId ? normalizeId(targetId) : ''
      if (normTarget) {
        const exact = scenes.find(s => normalizeId(s.scene_id) === normTarget)
        if (exact) {
          const pct = Math.min(100, Math.round((exact._score || 0) * 100))
          return { scene: exact, matchType: 'exact', scorePct: pct }
        }
      }
      const top = scenes[0]
      const pct = Math.min(100, Math.round((top._score || 0) * 100))
      return { scene: top, matchType: 'score', scorePct: pct }
    },
    async searchSceneByQuery (q) {
      const trimmed = String(q || '').trim()
      if (!trimmed) return []
      const resp = await ky.get('/api/scene/search', {
        searchParams: { q: trimmed },
        timeout: 60000
      }).json()
      return Array.isArray(resp && resp.scenes) ? resp.scenes : []
    },
    async searchAllRows () {
      this.searchingAll = true
      const cache = new Map()
      let done = 0
      const total = this.rows.length
      this.statusMessage = `既存DBを検索中... (0 / ${total})`

      const concurrency = 4
      let cursor = 0
      const worker = async () => {
        while (cursor < total) {
          const idx = cursor++
          const row = this.rows[idx]
          const q = String(row.queryString || '').trim()
          row.searching = true
          try {
            let scenes = []
            if (q) {
              if (!cache.has(q)) {
                cache.set(q, this.searchSceneByQuery(q))
              }
              scenes = await cache.get(q)
            }
            const picked = this.pickBestScene(scenes, row)
            row.matchedScene = picked.scene
            row.matchType = picked.matchType
            row.scorePct = picked.scorePct
          } catch (err) {
            console.warn('Search failed for', q, err)
          } finally {
            row.searching = false
            done++
            this.statusMessage = `既存DBを検索中... (${done} / ${total})`
          }
        }
      }

      await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()))
      this.searchingAll = false
      this.statusMessage = `既存DB検索完了（Assign対象: ${this.eligibleRows.length} / ${total} 件）`
    },
    async reSearchRow (row) {
      if (!row || row.searching || this.isBusy) return
      const q = String(row.queryString || '').trim()
      const parsed = extractDVDID(q)
      if (parsed) {
        row.dvdId = parsed.toUpperCase()
      }
      row.searching = true
      try {
        const scenes = q ? await this.searchSceneByQuery(q) : []
        const picked = this.pickBestScene(scenes, row)
        row.matchedScene = picked.scene
        row.matchType = picked.matchType
        row.scorePct = picked.scorePct
      } catch (err) {
        console.error('Row search failed:', err)
      } finally {
        row.searching = false
      }
    },
    stopScrape () {
      this.scrapeCancelled = true
    },
    async runBatchJavrScrape () {
      const targets = [...this.pendingScrapeIds]
      if (targets.length === 0 || this.isBusy) return

      this.scraping = true
      this.scrapeCancelled = false
      let processed = 0
      let newlyMatched = 0

      for (const item of targets) {
        if (this.scrapeCancelled) {
          this.statusMessage = `JAVR検索を中断しました (${processed} / ${targets.length} 件)`
          break
        }
        processed++
        this.statusMessage = `JAVR検索中 (${processed} / ${targets.length}): ${item.query}`

        const affectedRows = this.rows.filter(r => {
          if (r.assigned) return false
          const cid = extractDVDID(r.queryString) || r.dvdId
          return cid && normalizeId(cid) === item.norm
        })
        affectedRows.forEach(r => { r.scraping = true })

        try {
          await ky.post('/api_custom/task/scrape-javr-sync', {
            json: { s: this.javrScraper, q: item.query },
            timeout: 120000
          }).json()
          this.$set(this.scrapedIds, item.norm, true)

          // Re-search affected rows after scrape
          const scenes = await this.searchSceneByQuery(item.query)
          for (const r of affectedRows) {
            r.scraped = true
            const hadMatch = !!r.matchedScene && this.isScoreAccepted(r)
            const picked = this.pickBestScene(scenes, r)
            if (picked.scene) {
              r.matchedScene = picked.scene
              r.matchType = picked.matchType
              r.scorePct = picked.scorePct
              if (!hadMatch && this.isScoreAccepted(r)) {
                newlyMatched++
              }
            }
          }
        } catch (err) {
          console.warn('JAVR scrape failed for', item.query, err)
          this.$set(this.scrapedIds, item.norm, true)
          affectedRows.forEach(r => { r.scraped = true })
        } finally {
          affectedRows.forEach(r => { r.scraping = false })
        }
      }

      if (!this.scrapeCancelled) {
        this.statusMessage = `JAVR検索完了（${processed} ID処理 / 新規マッチ: ${newlyMatched} 件）`
      }
      this.scraping = false
    },
    async runBatchAssign () {
      const targets = [...this.eligibleRows]
      if (targets.length === 0 || this.isBusy) return

      this.assigning = true
      let successCount = 0
      let failCount = 0

      for (let i = 0; i < targets.length; i++) {
        const row = targets[i]
        this.statusMessage = `Assign実行中... (${i + 1} / ${targets.length})`
        try {
          await ky.post('/api/files/match', {
            json: {
              file_id: parseInt(row.file.id, 10),
              scene_id: row.matchedScene.scene_id
            }
          })
          row.assigned = true
          successCount++
        } catch (err) {
          console.error('Assign failed for file', row.file.id, err)
          failCount++
        }
      }

      this.assigning = false
      this.$store.dispatch('files/load')

      if (failCount === 0) {
        this.statusMessage = `一括Assign完了（${successCount} 件を紐づけました）`
        this.$buefy.toast.open({
          message: `${successCount} 件の動画ファイルを一括 Assign しました`,
          type: 'is-success',
          duration: 4000
        })
      } else {
        this.statusMessage = `一括Assign完了（成功: ${successCount} 件 / 失敗: ${failCount} 件）`
        this.$buefy.toast.open({
          message: `一括 Assign: 成功 ${successCount} 件 / 失敗 ${failCount} 件`,
          type: 'is-warning',
          duration: 5000
        })
      }
    },
    close () {
      if (this.isBusy) return
      this.$emit('close')
    }
  }
}
</script>

<style scoped>
.batch-match-modal {
  z-index: 50;
}

.batch-match-card {
  width: 95vw;
  max-width: 1480px;
  height: 90vh;
}

.batch-head-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.batch-match-body {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  overflow: hidden;
  padding: 0.9rem 1rem;
}

.batch-toolbar {
  padding: 0.75rem 1rem;
  margin-bottom: 0;
  background: #f8fafc;
}

.batch-toolbar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
}

.batch-score-control {
  flex: 1 1 280px;
  max-width: 420px;
}

.batch-score-header {
  display: flex;
  align-items: center;
  margin-bottom: 0.15rem;
}

.batch-javr-control {
  flex: 0 1 auto;
}

.batch-toolbar-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-top: 0.65rem;
  padding-top: 0.55rem;
  border-top: 1px solid #e2e8f0;
}

.batch-progress-text {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.82rem;
  color: #334155;
  font-weight: 600;
}

.batch-table-wrap {
  flex: 1;
  overflow: auto;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
}

.batch-table thead th {
  position: sticky;
  top: 0;
  background: #f1f5f9;
  z-index: 2;
  font-size: 0.8rem;
}

.batch-table td {
  vertical-align: middle;
}

.batch-filename-cell {
  max-width: 340px;
}

.batch-filename {
  font-size: 0.84rem;
  font-weight: 600;
  word-break: break-all;
}

.batch-filepath {
  font-size: 0.72rem;
  color: #64748b;
  word-break: break-all;
}

.batch-renamed-preview {
  display: inline-flex;
  align-items: flex-start;
  gap: 0.25rem;
  margin-top: 0.25rem;
  padding: 0.14rem 0.42rem;
  border-radius: 4px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1d4ed8;
  font-size: 0.76rem;
  font-weight: 600;
  word-break: break-all;
}

.batch-renamed-preview.is-unchanged {
  background: #f1f5f9;
  border-color: #e2e8f0;
  color: #64748b;
  font-weight: 500;
}

.batch-renamed-icon {
  flex-shrink: 0;
  margin-top: 1px;
}

.batch-thumb {
  width: 88px;
  height: 58px;
  object-fit: cover;
  border-radius: 4px;
  display: block;
}

.batch-scene-id {
  white-space: nowrap;
}

.is-row-excluded {
  opacity: 0.45;
  background-color: #f8fafc !important;
}

.is-row-low-score {
  background-color: #fffbeb !important;
}

.is-row-assigned {
  background-color: #f0fdf4 !important;
}

.batch-modal-foot {
  justify-content: space-between;
  align-items: center;
  padding: 0.75rem 1rem;
}
</style>
