<template>
  <div class="container">
    <b-loading :is-full-page="false" :active.sync="isLoading"></b-loading>
    <div class="content">
      <h3>{{$t("Custom > Thumbnail Settings")}}</h3>
      <hr/>
      <b-tabs v-model="activeTab" size="medium" type="is-boxed" style="margin-left: 0px" id="importexporttab">
            <b-tab-item label="Schedules"/>
            <b-tab-item label="Settings"/>
            <b-tab-item label="Clean"/>
      </b-tabs>
      <div class="columns">
        <div class="column">

          <section>
          <!-- Thumbnail Related Settings -->
          <div v-if="activeTab == 0">
              <b-field>
                <b-switch v-model="thumbnailEnabled">Enable schedule</b-switch>
              </b-field>
              <b-field v-if="thumbnailEnabled">
                <b-slider v-model="thumbnailHourInterval" :min="1" :max="23" :step="1" ></b-slider>
                <div class="column is-one-third" style="margin-left:.75em">{{`Run every ${this.thumbnailHourInterval} hour${this.thumbnailHourInterval > 1 ? 's': ''}`}}</div>
              </b-field>
              <b-field>
                <b-switch v-if="thumnbnailEnabled" v-model="useThumnbnailTimeRange">Limit time of day</b-switch>
              </b-field>
              <div v-if="useThumnbnailTimeRange && thumbnailEnabled">
                <b-field>
                  <b-slider v-model="thumbnailTimeRange" :min="0" :max="48" :step="1" :custom-formatter="val => timeRange[val]" @input="restrictThumbnailTo24Hours">
                    <b-slider-tick :value="0">00:00</b-slider-tick>
                    <b-slider-tick :value="6">06:00</b-slider-tick>
                    <b-slider-tick :value="12">12:00</b-slider-tick>
                    <b-slider-tick :value="18">18:00</b-slider-tick>
                    <b-slider-tick :value="24">Midnight</b-slider-tick>
                    <b-slider-tick :value="30">06:00</b-slider-tick>
                    <b-slider-tick :value="36">12:00</b-slider-tick>
                    <b-slider-tick :value="42">18:00</b-slider-tick>
                    <b-slider-tick :value="48">00:00</b-slider-tick>
                  </b-slider>
                  <div class="column is-one-third" style="margin-left:.75em">{{`${this.timeRange[this.thumbnailTimeRange[0]]} - ${this.timeRange[this.thumbnailTimeRange[1]]}`}}</div>
                </b-field>
                <b-field>
                  <b-slider v-model="thumbnailMinuteStart" :min="0" :max="60" :step="1" ></b-slider>
                  <div class="column is-one-third" style="margin-left:.75em">{{ minutesStartMsg(thumbnailMinuteStart) }}</div>
                </b-field>
                <p>
                  Thumbnail Generation of a scene will not start after the Time Window Ends
                </p>
              </div>
              <br/>
              <b-field label="Startup">
                  <b-slider v-model="thumbnailStartDelay" :min="0" :max="60" :step="1" ></b-slider>
                  <div class="column is-one-third" style="margin-left:.75em">{{ delayStartMsg(thumbnailStartDelay) }}</div>
              </b-field>
              <p>
                BETA NOTE: Please note this is CPU-heavy process, if approriate limit the Time of Day the task runs  
              </p>                  
              
          </div>

          <!-- Actor Related Settings -->
           <div v-if="activeTab == 1">

            <b-field label="Start time">
              <div class="columns">
                <div class="column is-two-thirds">
                  <b-slider :min="0" :max="60" :step="5" :tooltip="false" v-model="thumbStartTime"></b-slider>
                </div>
                <div class="column">
                  <div class="content">{{thumbStartTime}}sec</div>
                </div>
              </div>
            </b-field>

            <div class="field">
              <label class="label">Interval seconds</label>
              <div class="columns">
                <div class="column is-two-thirds">
                  <b-slider :min="5" :max="120" :step="5" :tooltip="false" v-model="thumbInterval"></b-slider>
                </div>
                <div class="column">
                  <div class="content">{{thumbInterval}}px</div>
                </div>
              </div>
            </div>

            <div class="field">
              <label class="label">Thumbnail resolution</label>
              <div class="columns">
                <div class="column is-two-thirds">
                  <b-slider :min="100" :max="400" :step="20" :tooltip="false" v-model="thumbResolution"></b-slider>
                </div>
                <div class="column">
                  <div class="content">{{thumbResolution}}px</div>
                </div>
              </div>
            </div>

            <b-field>
              <b-checkbox v-model="useCUDAEncode">Use HW Encode (CUDA)</b-checkbox>
            </b-field>
            <p>
                NOTE: The time accuracy of thumbnails varies depending on the keyframe acquisition.
            </p>    
          </div>
          <div v-if="activeTab == 2">
              <p><strong>Clean Thumbnails</strong></p>
              <p>
                Clean thumbnails created with different settings.
              </p>
              <b-field>
                <b-button type="is-small" @click="cleanThumbnails" style="margin-right:1em">Clean</b-button>
              </b-field>
          </div>
            
          <hr/>
              <b-field grouped>
                <b-button type="is-primary" @click="saveSettings" style="margin-right:1em">Save settings</b-button>
                <b-button type="is-info" :loading="isGeneratingThumbnails" :disabled="isGeneratingThumbnails" @click="generateThumbnailsNow">サムネイル作成を即時開始</b-button>
              </b-field>
          </section>
          <hr/>
          <section>
            <p>
              Restart XBVR to use new schedule settings
            </p>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import ky from 'ky'
import prettyBytes from 'pretty-bytes'

export default {
  name: 'CustomThumbnail',
  data () {
    return {
      isLoading: true,
      isGeneratingThumbnails: false,
      activeTab: 0,
      
      thumbnailEnabled: false,
      thumbnailTimeRange:[0,23],
      thumbnailHourInterval: 0,
      thumbnailMinuteStart: 0,
      thumbnailStartDelay: 0,
      lastThumbnailTimeRange: [0,23],
      useThumbnailTimeRange: false,     

      timeRange: ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00', '08:00', '09:00', '10:00', '11:00',
        '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00',
        '00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00', '08:00', '09:00', '10:00', '11:00',
        '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00', '00:00'],
      
      thumbStartTime:25,
      thumbInterval :30,
      thumbResolution: 200,
      useCUDAEncode: true,

      savedThumbStartTime:25,
      savedThumbInterval :30,
      savedThumbResolution: 200,
      savedUseCUDAEncode: true,
      
    }
  },
  async mounted () {
    await this.loadState()
  },
  computed: {
  },
  methods: {
    async generateThumbnailsNow () {
      if (this.isGeneratingThumbnails) return
      this.isGeneratingThumbnails = true
      try {
        const res = await ky.get('/api_custom/task/preview/generate').json()
        if (res && res.started) {
          this.$buefy.toast.open({
            message: 'サムネイル作成処理をバックグラウンドで開始しました',
            type: 'is-success',
            duration: 4000
          })
        } else {
          this.$buefy.toast.open({
            message: (res && res.message) || 'サムネイル作成処理は既に実行中です',
            type: 'is-info'
          })
        }
      } catch (err) {
        console.error('Thumbnail generate API error:', err)
        this.$buefy.toast.open({
          message: 'サムネイル作成の開始に失敗しました',
          type: 'is-danger'
        })
      } finally {
        this.isGeneratingThumbnails = false
      }
    },
    async cleanThumbnails() {
      await ky.post('/api_custom/thumbnail/cleanup', {
        json: { 
          start: this.savedThumbStartTime,
          interval: this.savedThumbInterval,
          resolution: this.savedThumbResolution,
          useCUDAEncode: this.savedUseCUDAEncode
        }
      })
        .json()
        .then(data => {
          console.log('Cleanup result:', data)
          this.$buefy.toast.open({
            message: `削除件数: ${data.deleted_count}`,
            type: 'is-success'
          })
        })
        .catch(err => {
          console.error('Cleanup API error:', err)
          this.$buefy.toast.open({
            message: 'サムネイル削除に失敗しました',
            type: 'is-danger'
          })
        })
    },
    async loadState () {
      this.isLoading = true
      await ky.get('/api_custom/options/state')
        .json()
        .then(data => {

          this.thumbnailEnabled = data.config.custom.thumbnailSchedule.enabled
          this.thumbnailHourInterval = data.config.custom.thumbnailSchedule.hourInterval
          this.useThumbnailTimeRange = data.config.custom.thumbnailSchedule.useRange
          this.thumbnailMinuteStart = data.config.custom.thumbnailSchedule.minuteStart
          if (data.config.custom.thumbnailSchedule.hourStart > data.config.custom.thumbnailSchedule.hourEnd) {
            this.thumbnailTimeRange = [data.config.custom.thumbnailSchedule.hourStart, data.config.custom.thumbnailSchedule.hourEnd + 24]
          } else {
            this.thumbnailTimeRange = [data.config.custom.thumbnailSchedule.hourStart, data.config.custom.thumbnailSchedule.hourEnd]            
          }
          this.thumbnailStartDelay = data.config.custom.thumbnailSchedule.runAtStartDelay

          this.thumbStartTime = data.config.custom.thumbnailParams.start
          this.thumbInterval = data.config.custom.thumbnailParams.interval
          this.thumbResolution = data.config.custom.thumbnailParams.resolution
          this.useCUDAEncode = data.config.custom.thumbnailParams.useCUDAEncode

          this.savedThumbStartTime = data.config.custom.thumbnailParams.start
          this.savedThumbInterval = data.config.custom.thumbnailParams.interval
          this.savedThumbResolution = data.config.custom.thumbnailParams.resolution
          this.savedUseCUDAEncode = data.config.custom.thumbnailParams.useCUDAEncode

          this.isLoading = false
        })
    },
    async saveSettings () {
      this.isLoading = true
      await ky.post('/api_custom/options/save', {
        json: { 
          saveDMMSettings: false,
          saveThumbnailSettings: true,

          thumbnailEnabled: this.thumbnailEnabled,
          thumbnailHourInterval: this.thumbnailHourInterval,
          thumbnailUseRange: this.useThumbnailTimeRange,
          thumbnailMinuteStart: this.thumbnailMinuteStart,
          thumbnailHourStart: this.thumbnailTimeRange[0],
          thumbnailHourEnd: this.thumbnailTimeRange[1],
          thumbnailStartDelay:this.thumbnailStartDelay,

          thumbnailStartTime: this.thumbStartTime,
          thumbnailInterval: this.thumbInterval,
          thumbnailResolution: this.thumbResolution,
          thumbnailUseCUDAEncode:this.useCUDAEncode
          
        }
      })
        .json()
        .then(data => {
          
          this.savedThumbStartTime = this.thumbStartTime
          this.savedThumbInterval = this.thumbInterval
          this.savedThumbResolution = this.thumbResolution
          this.savedUseCUDAEncode = this.useCUDAEncode

          this.isLoading = false
        })
    },
    restrictThumbnailTo24Hours () {
      this.thumbnailTimeRange = this.restrictTo24Hours(this.thumbnailTimeRange, this.lastThumbnailTimeRange)
      this.lastThumbnailTimeRange = this.thumbnailTimeRange
    },
    restrictTo24Hours (timeRange, lastTimeRange) {
      // check the first time is not in the second 24 hours, no need, should be in the first 24 hours
      if (timeRange[0] > 23) {
        timeRange[0] = 23
        timeRange = [timeRange[0], timeRange[1]]
      }
      // check they are not trying to select more than a 24 hour range
      if ((timeRange[1] - timeRange[0]) > 23 ) {
        if (timeRange[0] === lastTimeRange[0] || timeRange[0] === lastTimeRange[1]) {
          timeRange = [timeRange[1] - 23, timeRange[1]]
        } else {
          timeRange = [timeRange[0], timeRange[0] + 23]
        }
      }
      return timeRange
    },
    minutesStartMsg (start) {
      if (start === 0) {
        return 'Start on the hour'
      }
      if (start === 1) {
        return 'Start at 1 minute past the hour'
      }
      return `Start at ${start} minutes past the hour`
    },
    delayStartMsg (start) {
      if (start === 0) {
        return 'Do not run at statup'
      }else{
        if (start === 1) {
          return `Run at 1 minute after startup`
        }else{
          return `Run at ${start} minutes after startup`
        }
      }
    },

    prettyBytes
  }
}
</script>
