import { lazy, useCallback, useEffect, useRef, useState } from "react";
import useAuth from "@/hooks/useAuth";
import useSocketContext from "@/hooks/useSocketContext";
import { Device } from "mediasoup-client";
import { toast } from "sonner";
import type { AppData, Consumer, DtlsParameters, RtpCapabilities, RtpParameters, Transport } from "mediasoup-client/types";
import { useNavigate, useParams } from "react-router-dom";
import { ClassStartPermissionAlert } from "@/components/classroom/ClassStartPermissionAlert";
import SidebarTabs from "@/components/classroom/SidebarTabs";
import LiveSubtitle from "@/components/LiveSubtitle";         // ← AI: subtitle overlay
import SessionEndPage from "@/components/SessionEndPage";     // ← AI: post-session page

import VideoStage from "@/components/classroom/VideoStage";
const ControlBarForStudent = lazy(() => import("./ControlBarForStudent"));

interface IJoinRoom {
    rtpCapabilities: RtpCapabilities,
    error?: string
}

const LiveStudentPage = () => {
    const [isModalOpen, setIsModalOpen] = useState(true);
    const [openChat, setOpenChat] = useState(false);
    const [viewerCount] = useState(42);
    const { user, isInstructor } = useAuth();
    const { socket } = useSocketContext();
    const { lectureId } = useParams<{
        classroomId: string;
        lectureId: string;
    }>();

    const teacherVideoRef = useRef<HTMLVideoElement | null>(null);
    const screenVideoRef = useRef<HTMLVideoElement | null>(null);
    const screenStreamRef = useRef<MediaStream | null>(null);
    const deviceRef = useRef<Device>(null);
    const consumerTransportRef = useRef<Transport>(null);
    const screenVideoConsumerRef = useRef<Consumer | null>(null);
    const screenAudioConsumerRef = useRef<Consumer | null>(null);
    const [isScreenSharing, setIsScreenSharing] = useState(false);
    const navigate = useNavigate();

    // ── AI: Subtitle state ───────────────────────────────────────────────────
    const [liveSubtitleText, setLiveSubtitleText] = useState("");   // yellow interim text
    const [finalSubtitleText, setFinalSubtitleText] = useState(""); // confirmed final text
    const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
    const [sessionEnded, setSessionEnded] = useState(false); // triggers SessionEndPage


    const clearStream = () => {
        if (!teacherVideoRef.current) return;
        teacherVideoRef.current.srcObject = null;
        teacherVideoRef.current = null;

        if (screenVideoRef.current) {
            screenVideoRef.current.srcObject = null;
            screenVideoRef.current = null;
        }

        if (deviceRef.current) {
            deviceRef.current = null;
        }

        stop();
    };

    function leaveRoom() {
        if (!socket) return;
        socket.emit("leave:live-session");
        clearStream();
        // ── AI: Show summary + quiz instead of just clearing ─────────────────
        setSessionEnded(true);
    }

    function goConnect() {
        return deviceRef.current === null ? joinRoom() : createRecvTransport();
    }

    const joinRoom = async () => {
        try {
            if (!socket) return;

            const Payload = {
                roomId: lectureId,
                userId: user?._id,
                name: user?.firstName
            };

            const { rtpCapabilities, error }: IJoinRoom = await socket.emitWithAck('join:live-session', Payload);

            if (error) {
                toast.error(error);
                navigate("/");
                return;
            }

            const device = new Device();
            await device.load({ routerRtpCapabilities: rtpCapabilities });
            deviceRef.current = device;

            await createRecvTransport();

        } catch (error: unknown) {
            if (error instanceof Error && error.name === 'UnsupportedError')
                toast.error("browser not supported");
        }
    };

    const createRecvTransport = async () => {
        if (!socket || !deviceRef.current) return;

        const downTransport = await socket.emitWithAck('createWebRtcTransport', { isSender: false, roomId: lectureId });
        if (downTransport.error) return;

        const consumerTransport = deviceRef.current.createRecvTransport(downTransport);

        consumerTransport.on('connect', async ({ dtlsParameters }: { dtlsParameters: DtlsParameters }, cb: () => void) => {
            try {
                const res = await socket.emitWithAck('transport-connect', {
                    roomId: lectureId,
                    transportId: consumerTransport.id,
                    dtlsParameters,
                });
                if (res?.error) return;
                cb();
            } catch { console.log("createrecvTransport error") }
        });

        consumerTransportRef.current = consumerTransport;

        const producers = await socket.emitWithAck('get-producres', { roomId: lectureId });

        for (const producerInfo of producers) {
            const producerId = producerInfo.id;
            const appData: AppData = producerInfo.appData;
            await createConsumer(producerId, appData);
        }
    };

    const createConsumer = useCallback(async (producerId: string, appData: AppData) => {
        if (!socket || !deviceRef.current || !consumerTransportRef.current) return;

        const res: { error?: string, id: string, producerId: string, kind: 'video' | 'audio', rtpParameters: RtpParameters } =
            await socket.emitWithAck('consume', {
                roomId: lectureId,
                producerId,
                rtpCapabilities: deviceRef.current.rtpCapabilities
            });

        if (res.error) return;

        const recvTransport = consumerTransportRef.current;
        const consumer = await recvTransport.consume(res);
        const { kind } = res;
        const mediatag = appData?.mediaTag;

        // CAM VIDEO
        if (kind === 'video' && mediatag === "cam-video" && teacherVideoRef.current) {
            const stream = new MediaStream([consumer.track]);
            teacherVideoRef.current.srcObject = stream;
            teacherVideoRef.current.autoplay = true;
            teacherVideoRef.current.playsInline = true;
            teacherVideoRef.current.play();
            socket.emit('consumer-resume', { consumerId: consumer.id, roomId: lectureId });
        }

        // MIC AUDIO
        if (kind === 'audio' && mediatag === "mic-audio") {
            const audioEl = document.createElement('audio');
            audioEl.autoplay = true;
            audioEl.srcObject = new MediaStream([consumer.track]);
            audioEl.play();
            document.body.appendChild(audioEl);
            socket.emit('consumer-resume', { roomId: lectureId, consumerId: consumer.id });
        }

        // SCREEN VIDEO
        if (kind === "video" && mediatag === "screen-video") {
            screenVideoConsumerRef.current = consumer;
            attachScreenStream();

            consumer.on("transportclose", () => {
                if (screenVideoRef.current) {
                    screenVideoRef.current.pause();
                    screenVideoRef.current.srcObject = null;
                }
                screenVideoConsumerRef.current = null;
                screenAudioConsumerRef.current = null;
                setIsScreenSharing(false);
            });

            socket.emit("consumer-resume", { roomId: lectureId, consumerId: consumer.id });
            return;
        }

        // SCREEN AUDIO
        if (kind === "audio" && mediatag === "screen-audio") {
            screenAudioConsumerRef.current = consumer;
            attachScreenStream();

            consumer.on("transportclose", () => {
                screenAudioConsumerRef.current = null;
                setIsScreenSharing(false);
            });

            socket.emit("consumer-resume", { roomId: lectureId, consumerId: consumer.id });
            return;
        }

    }, [lectureId, socket]);

    function attachScreenStream() {
        if (!screenVideoConsumerRef.current) return;

        setIsScreenSharing(true);

        const stream = new MediaStream();
        stream.addTrack(screenVideoConsumerRef.current.track);

        if (screenAudioConsumerRef.current) {
            stream.addTrack(screenAudioConsumerRef.current.track);
        }

        screenStreamRef.current = stream;
        setIsScreenSharing(true);
    }

    useEffect(() => {
        if (!isScreenSharing) return;
        if (!screenVideoRef.current) return;
        if (!screenStreamRef.current) return;

        screenVideoRef.current.srcObject = screenStreamRef.current;
        screenVideoRef.current.muted = false;
        screenVideoRef.current.play().catch(() => { });
    }, [isScreenSharing]);


    useEffect(() => {
        if (!socket) return;

        socket.on("new-producer", ({ producerId, appData }) => {
            createConsumer(producerId, appData);
        });

        // ── AI: Receive live transcript chunks from teacher ───────────────────
        // Emitted by backend transcriptSocket.ts when teacher speaks
        socket.on("transcript:chunk", ({ text, interim }: { text: string; interim: string }) => {
            if (text) setFinalSubtitleText(prev => prev + " " + text);
            setLiveSubtitleText(interim ?? "");
        });

        // ── AI: Teacher ended session → show summary + quiz ───────────────────
        socket.on("live-session:closed", () => {
            clearStream();
            setSessionEnded(true);
        });

        return () => {
            socket.off("new-producer");
            socket.off("transcript:chunk");
            socket.off("live-session:closed");
        };
    }, [socket, createConsumer]);

    // ── AI: Render SessionEndPage when session is over ───────────────────────
    if (sessionEnded && lectureId) {
        return (
            <SessionEndPage
                sessionId={lectureId}
                onReturnHome={() => navigate("/")}
            />
        );
    }

    return (
        <div className="flex h-screen w-full bg-background text-foreground overflow-hidden font-sans">
            <main className="flex-1 flex flex-col gap-4 relative">

                <VideoStage
                    isScreenSharing={isScreenSharing}
                    screenRef={screenVideoRef}
                    videoRef={teacherVideoRef}
                    isInstructor={false}
                    peerCount={viewerCount}
                />

                <LiveSubtitle
                    text={liveSubtitleText}
                    finalText={finalSubtitleText}
                    isActive={subtitlesEnabled}
                />

                <ControlBarForStudent
                    isChatOpen={openChat}
                    onToggleCaption={() => setSubtitlesEnabled(v => !v)}
                    subtitlesEnabled={subtitlesEnabled}
                    onLeave={leaveRoom}
                    onToggleChat={() => setOpenChat(v => !v)}
                />

            </main>

            <ClassStartPermissionAlert isOpen={isModalOpen} setIsOpen={setIsModalOpen} onConfirm={goConnect} />
            {openChat && <SidebarTabs isTeacher={isInstructor} />}
        </div>
    );
};

export default LiveStudentPage;