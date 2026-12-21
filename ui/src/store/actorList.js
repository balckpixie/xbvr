import ky from 'ky'
import Vue from 'vue'

function trimActorForList (actor) {
  if (!actor || typeof actor !== 'object') return actor
  return Object.assign({}, actor, {
    biography: '',
    urls: '',
    aliases: '',
    scenes: Array.isArray(actor.scenes)
      ? actor.scenes.map(s => ({ id: s.id, is_available: s.is_available }))
      : []
  })
}

function defaultValue (v, d) {
  if (v === undefined) {
    return d
  }
  return v
}

const ratingFilterKeys = [
  'star_rating',
  'scene_rating',
  'rating_face',
  'rating_bust',
  'rating_style',
  'rating_vibe',
  'rating_erotic',
  'rating_preference'
]

function cloneDefaultRatingFilters (override) {
  const out = {}
  ratingFilterKeys.forEach(k => {
    const src = override && Array.isArray(override[k]) ? override[k] : [0, 1, 2, 3, 4, 5]
    out[k] = [...src]
  })
  return out
}

function cloneDefaultRatingFilterEnabled (override) {
  const out = {}
  ratingFilterKeys.forEach(k => {
    out[k] = override && typeof override[k] === 'boolean' ? override[k] : false
  })
  return out
}

const defaultFilterState = {
  dlState: 'available',
  cardSize: '2',  // 1 is now XS and 2 is now S

  lists: [],
  cast: [],
  sites: [],
  tags: [],
  scene_tags: [],
  scene_title: '',
  scene_id: '',
  cup_sizes: [],
  attributes: [],
  jumpTo: '',
  min_age: 0,
  max_age: 100,  
  min_height: 120,
  max_height: 220,  
  min_weight: 25,
  max_weight: 150,  
  min_count: 1,
  max_count: 150,  
  min_avail: 0,
  max_avail: 150,  
  min_rating: 0,
  max_rating: 5,
  min_scene_rating: 0,
  max_scene_rating: 5,
  rating_filters: cloneDefaultRatingFilters(),
  rating_filter_enabled: cloneDefaultRatingFilterEnabled(),
  sort: 'furigana_asc'
}

const state = {
  actors: [],
  ratingWeights: {
    face: 20,
    style: 20,
    bust: 15,
    vibe: 15,
    preference: 15,
    erotic: 15
  },
  ratingEnabled: {
    face: true,
    style: true,
    bust: true,
    vibe: true,
    preference: true,
    erotic: true
  },
  playlists: [],
  showFace: true,
  collectionView: 'home',
  isLoading: false,
  isLoadingMore: false,
  offset: 0,
  total: 0,
  limit: 18,
  show_actor_id: '',
  filterOpts: {
    cast: [],
    sites: [],
    tags: [],
    cup_sizes: []
  },
  filters: Object.assign({}, defaultFilterState, {
    rating_filters: cloneDefaultRatingFilters(),
    rating_filter_enabled: cloneDefaultRatingFilterEnabled()
  })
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
  prevActor: (state) => (currentActor) => {
    const i = state.actors.findIndex(actor => actor.id === currentActor.id)
    if (i === 0) {
      return null
    }
    return state.actors[i - 1]
  },
  nextActor: (state) => (currentActor) => {
    const i = state.actors.findIndex(actor => actor.id === currentActor.id)
    if (i === state.actors.length - 1) {
      return null
    }
    return state.actors[i + 1]
  },
  firstActor: (state) => () => {    
    return state.actors[0]
  },
  lastActor: (state) => () => {    
    return state.actors[state.actors.length-1]
  }
}

const mutations = {
  setShowFace (state, payload) {
    state.showFace = !!payload
  },
  setCollectionView (state, payload) {
    if (payload === 'results' || payload === 'distribution' || payload === 'gallery') {
      state.collectionView = payload
    } else {
      state.collectionView = 'home'
    }
  },
  setRatingWeights (state, payload) {
    if (!payload || typeof payload !== 'object') return
    state.ratingWeights = {
      face: Number(payload.face) || 0,
      style: Number(payload.style) || 0,
      bust: Number(payload.bust) || 0,
      vibe: Number(payload.vibe) || 0,
      preference: Number(payload.preference) || 0,
      erotic: Number(payload.erotic) || 0
    }
  },
  setRatingEnabled (state, payload) {
    if (!payload || typeof payload !== 'object') return
    state.ratingEnabled = {
      face: payload.face !== false,
      style: payload.style !== false,
      bust: payload.bust !== false,
      vibe: payload.vibe !== false,
      preference: payload.preference !== false,
      erotic: payload.erotic !== false
    }
  },
  setActors (state, payload) {
    state.actors = payload
  },
  toggleActorList (state, payload) {
    state.actors = state.actors.map(obj => {
      if (obj.actor_id === payload.actor_id) {
        if (payload.list === 'watchlist') {
          obj.watchlist = !obj.watchlist
        }
        if (payload.list === 'favourite') {
          obj.favourite = !obj.favourite
        }
        if (payload.list === 'needs_update') {
          obj.needs_update = !obj.needs_update
        }
      }
      return obj
    })

    ky.post('/api/actor/toggle', {
      json: {
        actor_id: payload.actor_id,
        list: payload.list
      }
    })
  },
  updateActor (state, payload) {
    state.actors = state.actors.map(obj => {
      if (obj.id === payload.id) {
        obj = payload
      }
      return obj
    })
  },
  stateFromJSON (state, payload) {
    try {
      const obj = JSON.parse(payload)
      const merged = Object.assign({}, defaultFilterState, obj)
      merged.rating_filters = cloneDefaultRatingFilters(obj && obj.rating_filters)
      merged.rating_filter_enabled = cloneDefaultRatingFilterEnabled(obj && obj.rating_filter_enabled)
      for (const [k, v] of Object.entries(merged)) {
        if (k === 'rating_filters' || k === 'rating_filter_enabled') {
          Vue.set(state.filters, k, v)
        } else {
          Vue.set(state.filters, k, Array.isArray(v) ? [...v] : v)
        }
      }
    } catch (err) {
    }
  },
  stateFromQuery (state, payload) {
    try {
      state.show_actor_id = payload.actor_id
      const obj = JSON.parse(Buffer.from(payload.q, 'base64').toString('utf-8'))
      const merged = Object.assign({}, defaultFilterState, obj)
      merged.rating_filters = cloneDefaultRatingFilters(obj && obj.rating_filters)
      merged.rating_filter_enabled = cloneDefaultRatingFilterEnabled(obj && obj.rating_filter_enabled)
      for (const [k, v] of Object.entries(merged)) {
        if (k === 'rating_filters' || k === 'rating_filter_enabled') {
          Vue.set(state.filters, k, v)
        } else {
          Vue.set(state.filters, k, Array.isArray(v) ? [...v] : v)
        }
      }
    } catch (err) {
    }
  }
}

const actions = {
  async loadRatingWeights ({ commit }) {
    try {
      const data = await ky.get('/api_custom/options/state').json()
      const w = data && data.config && data.config.custom && data.config.custom.actorRatingWeights
      if (w) {
        commit('setRatingWeights', w)
      }
      const e = data && data.config && data.config.custom && data.config.custom.actorRatingEnabled
      if (e) {
        commit('setRatingEnabled', e)
      }
    } catch (e) {
      // ignore
    }
  },
  async filters ({ state }) {
    state.playlists = await ky.get('/api/playlist/actor').json()
    state.filterOpts = await ky.get('/api/actor/filters').json()    
  },
  async load ({ state, getters, commit }, params) {
    const iOffset = params.offset || 0
    const append = !!params.append

    if (append) {
      if (state.isLoadingMore || state.isLoading) return
      state.isLoadingMore = true
    } else {
      state.isLoading = true
    }

    const q = Object.assign({}, state.filters)
    q.offset = iOffset
    q.limit = params.limit || state.limit

    try {
      const data = await ky
        .post('/api/actor/list', { json: q })
        .json()

      state.filters.jumpTo = '' // clear the jumpto value now that we have the data
      const incoming = (data.actors || []).map(trimActorForList)

      if (iOffset === 0 || !append) {
        commit('setActors', incoming)
      } else {
        const existingIds = new Set(state.actors.map(a => a.id))
        const next = incoming.filter(a => !existingIds.has(a.id))
        commit('setActors', state.actors.concat(next))
      }
      state.offset = data.offset + q.limit
      state.total = data.results
    } finally {
      state.isLoading = false
      state.isLoadingMore = false
    }
  }
}

export default {
  namespaced: true,
  state,
  getters,
  mutations,
  actions
}
