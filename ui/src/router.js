import Vue from 'vue'
import Router from 'vue-router'

import Options from './views/options/Options'
import Scenes from './views/scenes/Scenes'
import Actors  from './views/actors/Actors'
import ActorsCollection from './views/actors/ActorsCollection'
import Files from './views/files/Files'
import DeleteRequests from './views/files/DeleteRequests'

Vue.use(Router)

export default new Router({
  mode: 'hash',
  base: process.env.BASE_URL,
  routes: [
    {
      path: '/',
      name: 'scenes',
      component: Scenes
    },
    {
      path: '/actors',
      name: 'actors',
      component: Actors
    },
    {
      path: '/actors-collection',
      name: 'actorsCollection',
      component: ActorsCollection
    },
    {
      path: '/files',
      name: 'files',
      component: Files
    },
    {
      path: '/heresphere-deletes',
      name: 'heresphereDeletes',
      component: DeleteRequests
    },
    {
      path: '/options',
      name: 'options',
      component: Options
    }
  ]
})
