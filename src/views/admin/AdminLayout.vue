<script setup>
import '../../assets/admin.css';
import { watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuth } from '../../composables/useAuth.js';
import { adminNavItems } from '../../lib/desktop-nav.js';

// 桌面分区在侧栏里。这行链接只给窄屏用，返回仍由外壳的顶栏或侧栏承担。
const route = useRoute();
const router = useRouter();
const auth = useAuth();
// 入口可以先用缓存里的管理员身份。复核后如果已经不是管理员，立刻离开后台。
watch(() => auth.profile.value?.role, (role) => {
  if (auth.user.value && role && role !== 'A') router.replace('/device');
});
</script>

<template>
  <div class="admin-console">
    <nav class="admin-sections" aria-label="后台分区">
      <RouterLink
        v-for="item in adminNavItems"
        :key="item.to"
        :to="item.to"
        :class="{ 'is-active': item.match(route.path) }"
        :aria-current="item.match(route.path) ? 'page' : undefined"
      >{{ item.label }}</RouterLink>
    </nav>
    <RouterView />
  </div>
</template>
