package lt.tomexas.itemembed.core

import kotlin.test.Test
import kotlin.test.assertEquals

class SceneFacingTest {
    @Test
    fun `without an argument a player's own facing is used, and the console has none`() {
        assertEquals(SceneFacing.Choice.Facing(-45f), SceneFacing.parse(null, playerYaw = -45f))
        assertEquals(SceneFacing.Choice.Facing(null), SceneFacing.parse(null, playerYaw = null))
    }

    @Test
    fun `directions are Minecraft's yaw - south 0, west 90, north 180, east 270`() {
        assertEquals(SceneFacing.Choice.Facing(0f), SceneFacing.parse("south", 12f))
        assertEquals(SceneFacing.Choice.Facing(90f), SceneFacing.parse("West", 12f))
        assertEquals(SceneFacing.Choice.Facing(180f), SceneFacing.parse("north", null))
        assertEquals(SceneFacing.Choice.Facing(270f), SceneFacing.parse("east", null))
    }

    @Test
    fun `a number is taken as degrees, and none saves no facing`() {
        assertEquals(SceneFacing.Choice.Facing(135.5f), SceneFacing.parse("135.5", 12f))
        assertEquals(SceneFacing.Choice.Facing(null), SceneFacing.parse("none", 12f))
        assertEquals(SceneFacing.Choice.Invalid, SceneFacing.parse("up", 12f))
    }

    @Test
    fun `names a facing by its nearest direction`() {
        assertEquals("north", SceneFacing.describe(180f))
        assertEquals("north", SceneFacing.describe(-170f))
        assertEquals("east", SceneFacing.describe(-90f))
        assertEquals("south", SceneFacing.describe(350f))
        assertEquals("west", SceneFacing.describe(100f))
    }

    @Test
    fun `offers the directions and none for tab completion`() {
        assertEquals(listOf("north", "east", "south", "west", "none"), SceneFacing.OPTIONS)
    }
}
