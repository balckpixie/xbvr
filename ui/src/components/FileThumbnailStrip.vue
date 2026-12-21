<template>
  <div v-if="samples.length > 0" class="file-thumb-strip">
    <div
      v-for="(sample, idx) in samples"
      :key="idx"
      class="file-thumb-item"
      :class="{ 'is-active': idx === activeIndex }"
      @click.stop="$emit('thumbnail-clicked', sample.duration)"
    >
      <img class="thumbsImage" :src="sample.dataUrl" :alt="sample.timeLabel" />
      <span v-if="idx === activeIndex" class="thumb-playing-badge" :title="`現在の再生位置付近 (${sample.timeLabel})`">
        &#9654; 再生中
      </span>
      <div class="thumb-popup">{{ sample.timeLabel }}</div>
    </div>
  </div>
</template>

<script>
import { extractSampleThumbnails } from '../utils/thumbnailSprite'

export default {
  name: 'FileThumbnailStrip',
  props: {
    file: {
      type: Object,
      required: true
    },
    maxCount: {
      type: Number,
      default: 8
    },
    currentTime: {
      type: Number,
      default: -1
    }
  },
  data () {
    return {
      samples: []
    }
  },
  computed: {
    activeIndex () {
      if (this.currentTime < 0 || !Array.isArray(this.samples) || this.samples.length === 0) {
        return -1
      }
      // 現在の再生位置が含まれる区間（sample.duration <= currentTime となる最後のサムネイル）を選択
      let idx = -1
      for (let i = 0; i < this.samples.length; i++) {
        if (this.currentTime >= (this.samples[i].duration || 0)) {
          idx = i
        } else {
          break
        }
      }
      return idx >= 0 ? idx : 0
    }
  },
  watch: {
    'file.id': {
      immediate: true,
      handler () {
        this.loadSamples()
      }
    },
    'file.thumbnail_parameters' () {
      this.loadSamples()
    },
    'file.has_thumbnail' () {
      this.loadSamples()
    },
    'file._thumbVersion' () {
      this.loadSamples()
    }
  },
  methods: {
    async loadSamples () {
      this.samples = []
      if (!this.file || !this.file.has_thumbnail) return
      try {
        this.samples = await extractSampleThumbnails(this.file, this.maxCount)
      } catch (e) {
        this.samples = []
      }
    }
  }
}
</script>

<style scoped>
.file-thumb-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.file-thumb-item {
  position: relative;
  display: flex;
  overflow: visible;
  cursor: pointer;
}

.thumbsImage {
  width: 90px;
  height: 90px;
  object-fit: cover;
  display: block;
  border-radius: 6px;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}

.file-thumb-item.is-active {
  z-index: 4;
}

.file-thumb-item.is-active .thumbsImage {
  box-shadow: 0 0 0 3px #8b5cf6, 0 0 12px rgba(139, 92, 246, 0.85);
}

.thumb-playing-badge {
  position: absolute;
  left: 3px;
  bottom: 3px;
  background: rgba(124, 58, 237, 0.92);
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  padding: 2px 5px;
  border-radius: 4px;
  pointer-events: none;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
  white-space: nowrap;
}

.file-thumb-item:hover {
  z-index: 10;
}

.file-thumb-item:hover .thumbsImage {
  transform: scale(1.3);
  z-index: 2;
}

.thumb-popup {
  display: none;
  position: absolute;
  top: -5px;
  right: -10px;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
  z-index: 999;
}

.file-thumb-item:hover .thumb-popup {
  display: block;
}
</style>
