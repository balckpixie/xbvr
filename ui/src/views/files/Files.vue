<template>
  <div>
    <div class="container is-fluid">
      <div>
        <Filters @open-batch-match="showBatchMatch = true"/>
      </div>
      <div class="columns">
        <div class="column">
          <List/>
        </div>
      </div>
    </div>
    <Player v-if="showPlayerOverlay"/>
    <SceneMatch v-if="showMatchOverlay"/>
    <CreateScene v-if="showCreateOverlay"/>
    <BatchSceneMatch :active="showBatchMatch" @close="showBatchMatch = false"/>
  </div>
</template>

<script>
import Filters from './Filters'
import List from './List'
import Player from './Player'
import SceneMatch from './SceneMatch'
import CreateScene from './CreateScene'
import BatchSceneMatch from './BatchSceneMatch'

export default {
  name: 'Files',
  components: { Filters, List, Player, SceneMatch, CreateScene, BatchSceneMatch },
  data () {
    return {
      showBatchMatch: false
    }
  },
  computed: {
    showPlayerOverlay () {
      return this.$store.state.overlay.player.show
    },
    showMatchOverlay () {
      return this.$store.state.overlay.match.show
    },
    showCreateOverlay () {
      return this.$store.state.overlay.createScene.show
    }
  }
}
</script>
