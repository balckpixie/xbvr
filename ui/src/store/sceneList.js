import ky from 'ky'
import Vue from 'vue'

function defaultValue (v, d) {
  if (v === undefined) {
    return d
  }
  return v
}

const defaultFilterState = {
  dlState: 'available',
  cardSize: '2',  // 1 is now XS and 2 is now S

  lists: [],
  isAvailable: true,
  isAccessible: true,
  isHidden: false,
  isWatched: null,
  releaseMonth: '',
  cast: [],
  sites: [],
  tags: [],
  cuepoint: [],
  attributes: [],
  volume: 0,
  // Custom Black(Scene検索用パラメータ追加：動画件数)
  max_count: 30,
  min_count: 0,
  // Custom End
  sort: 'release_desc'
}

const state = {
  items: [],
  playlists: [],
  isLoading: false,
  offset: 0,
  total: 0,
  limit: 80,
  counts: {
    any: 0,
    available: 0,
    downloaded: 0,
    not_downloaded: 0,
    hidden: 0
  },
  show_scene_id: '',
  filterOpts: {
    cast: [],
    sites: [],
    tags: [],
    volumes: []
  },
  filters: defaultFilterState
}

const getters = {
  filterQueryParams: (state) => {
    const st = Object.assign({}, state.filters)
    delete st.cardSize

    return Buffer.from(JSON.stringify(st)).toString('base64')
  },
  getQueryParamsFromObject: (state) => (payload) => {
    const st = Object.assign({}, JSON.parse(payload))
    delete st.cardSize

    return Buffer.from(JSON.stringify(st)).toString('base64')
  },
  prevScene: (state) => (currentScene) => {
    const i = state.items.findIndex(item => item.scene_id === currentScene.scene_id)
    if (i === 0) {
      return null
    }
    return state.items[i - 1]
  },
  nextScene: (state) => (currentScene) => {
    const i = state.items.findIndex(item => item.scene_id === currentScene.scene_id)
    if (i === state.items.length - 1) {
      return null
    }
    return state.items[i + 1]
  }
}

const mutations = {
  setItems (state, payload) {
    state.items = payload
  },
  toggleSceneList (state, payload) {
    state.items = state.items.map(obj => {
      if (obj.scene_id === payload.scene_id) {
        if (payload.list === 'watchlist') {
          obj.watchlist = !obj.watchlist
        }
        if (payload.list === 'favourite') {
          obj.favourite = !obj.favourite
        }
        if (payload.list == 'watched') {
          obj.is_watched = !obj.is_watched
        }
        if (payload.list === 'trailerlist') {
          obj.trailerlist = !obj.trailerlist
        }
        if (payload.list === 'needs_update') {
          obj.needs_update = !obj.needs_update
        }
        if (payload.list === 'is_hidden') {
          obj.is_hidden = !obj.is_hidden
        }        
        if (payload.list === 'wishlist') {
          obj.wishlist = !obj.wishlist
        }
      }
      return obj
    })

    ky.post('/api/scene/toggle', {
      json: {
        scene_id: payload.scene_id,
        list: payload.list
      }
    })
  },
  updateScene (state, payload) {
    state.items = state.items.map(obj => {
      if (obj.scene_id === payload.scene_id) {
        obj = payload
      }
      return obj
    })
  },
  stateFromJSON (state, payload) {
    try {
      const obj = JSON.parse(payload)
      for (const [k, v] of Object.entries(obj)) {
        Vue.set(state.filters, k, v)
      }
    } catch (err) {
    }
  },
  stateFromQuery (state, payload) {
    try {
      state.show_scene_id=payload.scene_id
      const obj = JSON.parse(Buffer.from(payload.q, 'base64').toString('utf-8'))
      for (const [k, v] of Object.entries(obj)) {
        Vue.set(state.filters, k, v)
      }
    } catch (err) {
    }
  },
  // Custom Black（Scene削除機能追加）
  removeScene(state, sceneId) {
    state.items = state.items.filter(scene => scene.scene_id !== sceneId);
  // Custom End
  }
}

const actions = {
  async filters ({ state }) {
    state.playlists = await ky.get('/api/playlist', {timeout: 300000}).json()
    state.filterOpts = await ky.get('/api/scene/filters', {timeout: 300000}).json()

    // Reverse list of release months for display purposes
    state.filterOpts.release_month = state.filterOpts.release_month.reverse()
  },
  async load ({ state, getters, commit }, params) {
    const iOffset = params.offset || 0

    state.isLoading = true

    const q = Object.assign({}, state.filters)
    q.offset = iOffset
    q.limit = state.limit

    const data = await ky
      .post('/api/scene/list', {
        json: q,
        timeout: 6e6
      })
      .json()

    state.isLoading = false

    if (iOffset === 0) {
      commit('setItems', [])
    }

    commit('setItems', state.items.concat(data.scenes))
    state.offset = iOffset + state.limit
    state.total = data.results

    state.counts.any = data.count_any
    state.counts.available = data.count_available
    state.counts.downloaded = data.count_downloaded
    state.counts.not_downloaded = data.count_not_downloaded
    state.counts.hidden = data.count_hidden
  },

  // Custom Black（Scene削除機能追加）
  async deleteScene ({ commit }, payload) {
    if (!payload.skipConfirm) {
      const confirmDelete = window.confirm(
        `Do you really want to delete the scene "${payload.scene.title}" from "${payload.scene.studio}"?\n` +
        `If this is an existing scene, it will be re-added during the next scrape.`
      );
      if (!confirmDelete) return false;
    }

    try {
      await ky.post(`/api/scene/delete`, {
        json: {
          scene_id: payload.scene.id,
          delete_files: !!payload.deleteFiles
        }
      }).json();

      commit('removeScene', payload.scene.id);
      return true;
    } catch (error) {
      console.error('Error deleting scene:', error);
      return false;
    }
  }
  // Custom End
}

export default {
  namespaced: true,
  state,
  getters,
  mutations,
  actions
}
