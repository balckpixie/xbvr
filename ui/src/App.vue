<template>
  <div>
    <GlobalEvents
      :filter="e => !['INPUT', 'TEXTAREA'].includes(e.target.tagName)"
      @keypress.prevent.questionMark="$store.commit('overlay/showQuickFind')"
    />
    <Navbar/>
    <div class="navbar-pad">
      <router-view/>
    </div>

    <Details v-if="showOverlay"/>
    <EditScene v-if="showEdit" />
    <ActorDetails v-if="showActorDetails"/>
    <ActorCollectionDetails v-if="showActorCollection"/>
    <EditActor v-if="showActorEdit" />
    <!-- Custom Black -->
    <EditActorImage v-if="showActorEditImage" />
    <!-- Custom End -->
    <SearchStashdbScenes v-if="showSearchStashdbScenes" />
    <SearchStashdbActors v-if="showSearchStashdbActors" />

    <QuickFind/>
    <MigrationOverlay/>

    <Socket/>
  </div>
</template>

<script>
import GlobalEvents from 'vue-global-events'

import Navbar from './Navbar.vue'
import Socket from './Socket.vue'
import QuickFind from './QuickFind'
import Details from './views/scenes/Details'
import EditScene from './views/scenes/EditScene'
import ActorDetails from './views/actors/ActorDetails'
import ActorCollectionDetails from './views/actors/ActorCollectionDetails'
import EditActor from './views/actors/EditActor'
import SearchStashdbScenes from './views/scenes/SearchStashdbScenes'
import SearchStashdbActors from './views/actors/SearchStashdbActors'
import MigrationOverlay from './components/MigrationOverlay'
// Custom Black(Actor 画像編集モーダル追加)
import EditActorImage from './views/actors/EditActorImage.vue'
// Custom End

export default {
  components: { Navbar, Socket, QuickFind, GlobalEvents, Details, EditScene, ActorDetails, ActorCollectionDetails, EditActor, SearchStashdbScenes, SearchStashdbActors, MigrationOverlay
    // Custom Black
    ,EditActorImage
    // Custom End
  },
  computed: {
    showOverlay () {
      return this.$store.state.overlay.details.show
    },
    showEdit () {
      return this.$store.state.overlay.edit.show
    },
    showActorDetails() {
      return this.$store.state.overlay.actordetails.show
    },
    showActorCollection() {
      return this.$store.state.overlay.actorcollection.show
    },
    showActorEdit() {
      return this.$store.state.overlay.actoredit.show
    },
    showSearchStashdbScenes() {
      return this.$store.state.overlay.searchStashDbScenes.show
    },
    showSearchStashdbActors() {
      return this.$store.state.overlay.searchStashDbActors.show
    },
    // Custom Black
    showActorEditImage() {
      return this.$store.state.overlay.actoreditimage.show
    },
    // Custom End
  },
  mounted () {
    this.$store.dispatch('actorList/loadRatingWeights')
  }
}
</script>

<style>
  .navbar-pad {
    margin-top: 1em;
  }
  .modal-background {
    background-color: rgba(0, 0, 0, .40) !important;
  }
</style>
